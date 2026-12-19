import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { createPool } from "mysql2/promise";
import { afterAll, beforeAll, expect, it } from "vitest";
import { mollieOperationSchema } from "../../src/schema";
import type { MollieOperation } from "../../src/types";

let lost: MollieOperation | null;
const cleanups: Array<() => Promise<void>> = [];
afterAll(async () => {
	for (const cleanup of cleanups.reverse()) await cleanup();
});

// Everything but the stale row is checked here, outside `it.fails`: a connection
// or migration error, or the wrong writer winning, must fail the run.
beforeAll(async () => {
	const name = `mollie_test_${randomUUID().replaceAll("-", "")}`;
	const server = process.env.TEST_MYSQL_URL ?? "mysql://root:test@127.0.0.1:53306";
	// The disposable server has no TLS; mysql2 and MariaDB then need this to sign in.
	const open = (uri: string) => createPool({ uri, allowPublicKeyRetrieval: true });
	const admin = open(server);
	const url = new URL(server);
	url.pathname = `/${name}`;
	const sql = open(url.href);
	const prismaUrl = new URL(url.href.replace(/^mysql:/, "mariadb:"));
	prismaUrl.searchParams.set("allowPublicKeyRetrieval", "true");
	const generated = resolve("test/.generated/mysql");
	const { PrismaClient } = await import(pathToFileURL(resolve(generated, "client/index.js")).href);
	const client = new PrismaClient({
		adapter: new PrismaMariaDb(prismaUrl.href),
	});
	cleanups.push(async () => {
		await client.$disconnect();
		await sql.end();
		try {
			await admin.query(`DROP DATABASE IF EXISTS \`${name}\``);
		} finally {
			await admin.end();
		}
	});
	await admin.query(`CREATE DATABASE \`${name}\``);
	const ddl = await readFile(resolve(generated, "migration.sql"), "utf8");
	for (const statement of ddl.split(";")) if (statement.trim()) await sql.query(statement);
	await client.mollieOperation.create({
		data: {
			id: "claim",
			idempotencyKey: "claim",
			kind: "lifecycle_lock",
			referenceId: "test",
			status: "pending",
			createdAt: new Date(),
		},
	});
	let signalRead!: () => void;
	let continueLoser!: () => void;
	const snapshotRead = new Promise<void>((resolve) => {
		signalRead = resolve;
	});
	const applyLoser = new Promise<void>((resolve) => {
		continueLoser = resolve;
	});
	const adapter = (db: any) =>
		prismaAdapter(db, { provider: "mysql" })({
			plugins: [{ id: "contract", schema: mollieOperationSchema }],
		});
	const claim = (db: any, token: string) =>
		adapter(db).incrementOne<MollieOperation>({
			model: "mollieOperation",
			where: [
				{ field: "id", value: "claim" },
				{ field: "status", value: "pending" },
			],
			increment: {},
			set: { status: "succeeded", mollieId: token },
		});
	const loser = client.$transaction(
		async (tx: any) => {
			// Prisma's MySQL update reads before updating. Establish that snapshot
			// explicitly so the competing commit always happens between the reads.
			await tx.mollieOperation.findUniqueOrThrow({ where: { id: "claim" } });
			signalRead();
			await applyLoser;
			return claim(tx, "loser");
		},
		{ isolationLevel: "RepeatableRead" },
	);
	await snapshotRead;
	try {
		const winner = await claim(client, "winner");
		expect(winner?.mollieId).toBe("winner");
	} finally {
		continueLoser();
	}
	lost = await loser;
	const stored = await client.mollieOperation.findUniqueOrThrow({ where: { id: "claim" } });
	expect(stored.mollieId).toBe("winner");
});

// Why Prisma with MySQL is not supported. Once this stops failing, Prisma or
// Better Auth fixed it: run the billing tests on that combination again.
it.fails("Prisma/MySQL returns null when a guarded update loses to a committed writer", () => {
	expect(lost).toBeNull();
});
