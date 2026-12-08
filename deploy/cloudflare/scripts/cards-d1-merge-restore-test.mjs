#!/usr/bin/env node
/*
 * cards-d1-merge-restore-test.mjs
 * يطبّق ترحيل 0013 على قاعدة SQLite محلية بمعرّفات اصطناعية، ويثبت:
 *  - صف زكرياء في أبي عبيدة لا يُمسّ.
 *  - أي نسخة لزكرياء في الرحمة تُزال وحدها.
 *  - صف مقالة الأقدم وحسابه وبطاقته تُزال، والمعتمد عبد اللطيف مقالة يبقى.
 *  - إعادة تشغيل الترحيل idempotent، والاستعادة من جداول النسخ الاحتياطي تعمل.
 */
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

let passed = 0;
const failures = [];
function check(name, condition, detail = "") {
  if (condition) {
    passed++;
    console.log("PASS " + name);
  } else {
    failures.push(name + (detail ? ": " + detail : ""));
    console.log("FAIL " + name + (detail ? ": " + detail : ""));
  }
}

const migrationPath = fileURLToPath(new URL("../migrations/0013_dedup_maqala_student.sql", import.meta.url));
const productionSql = readFileSync(migrationPath, "utf8");
const replacements = [
  ["offline-872eba9b-ccca-42b1-94c3-09bf6f3a1773", "group-rahma"],
  ["offline-b7f03342-a298-425e-8cef-3bf81bc34b24", "group-rahman-new"],
  ["09cf927d-c6c9-41a5-9a59-c5ba6a98ce2d", "zakaria-student"],
  ["0bb75b55-a7b8-4280-bd18-2934ece0bd37", "zakaria-user"],
  ["student-20261126-maqala-abdellatif", "maqala-old-student"],
  ["ac91d473-96ef-4d36-9e6b-c9fc0316b775", "maqala-old-user"],
  ["aa2d4f83-f5a5-467e-b711-34589568c491", "maqala-new-student"],
  ["d7588198-cd17-4905-be5b-91fe6b6dd065", "maqala-new-user"]
];
let sql = productionSql;
for (const [from, to] of replacements) sql = sql.split(from).join(to);

function seed(db, zakariaGroup) {
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id TEXT PRIMARY KEY, display_name TEXT NOT NULL, identity_normalized TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL DEFAULT '', role TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z', must_change_password INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE students (
      id TEXT PRIMARY KEY, user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
      display_name TEXT NOT NULL, group_id TEXT, active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z'
    );
    CREATE TABLE academy_records (
      collection TEXT NOT NULL, id TEXT NOT NULL, owner_user_id TEXT, group_id TEXT, student_id TEXT,
      payload_json TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT '2026-01-01T00:00:00.000Z',
      PRIMARY KEY (collection, id)
    );
  `);
  const user = (id, name) => db.prepare("INSERT INTO users (id,display_name,identity_normalized,role) VALUES (?,?,?,?)").run(id, name, id + "@local.test", "student");
  const student = (id, userId, name, group) => db.prepare("INSERT INTO students (id,user_id,display_name,group_id) VALUES (?,?,?,?)").run(id, userId, name, group);
  const card = (id, name, group) => db.prepare("INSERT INTO academy_records (collection,id,group_id,student_id,payload_json) VALUES ('student_cards',?,?,?,?)")
    .run(id, group, id, JSON.stringify({ id, student_id: id, name, tokens: { profile: "dummy-token-for-" + id } }));
  user("zakaria-user", "زكرياء هب الريح");
  user("maqala-old-user", "مقالة عبد اللطيف");
  user("maqala-new-user", "عبد اللطيف مقالة");
  student("zakaria-student", "zakaria-user", "زكرياء هب الريح", zakariaGroup);
  student("maqala-old-student", "maqala-old-user", "مقالة عبد اللطيف", "group-rahma");
  student("maqala-new-student", "maqala-new-user", "عبد اللطيف مقالة", "group-rahman-new");
  card("zakaria-student", "زكرياء هب الريح", zakariaGroup);
  card("maqala-old-student", "مقالة عبد اللطيف", "group-rahma");
  card("maqala-new-student", "عبد اللطيف مقالة", "group-rahman-new");
}

const count = (db, table, where = "1=1") => db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`).get().n;
const hasStudent = (db, id) => count(db, "students", `id='${id}'`) === 1;
const hasUser = (db, id) => count(db, "users", `id='${id}'`) === 1;
const hasCard = (db, id) => count(db, "academy_records", `collection='student_cards' AND id='${id}'`) === 1;

function restore(db) {
  db.exec(`
    INSERT OR IGNORE INTO users SELECT * FROM _backup_0013_users;
    INSERT OR IGNORE INTO students SELECT * FROM _backup_0013_students;
    INSERT OR IGNORE INTO academy_records SELECT * FROM _backup_0013_academy_records;
  `);
}

function scenario(label, zakariaGroup, expectZakariaKept) {
  const db = new DatabaseSync(":memory:");
  seed(db, zakariaGroup);
  db.exec(sql);
  check(label + ": approved Maqala student kept", hasStudent(db, "maqala-new-student") && hasUser(db, "maqala-new-user") && hasCard(db, "maqala-new-student"));
  check(label + ": older Maqala student/user/card removed", !hasStudent(db, "maqala-old-student") && !hasUser(db, "maqala-old-user") && !hasCard(db, "maqala-old-student"));
  check(label + ": Zakaria handling matches group guard", hasStudent(db, "zakaria-student") === expectZakariaKept && hasCard(db, "zakaria-student") === expectZakariaKept && hasUser(db, "zakaria-user") === expectZakariaKept,
    JSON.stringify({ student: hasStudent(db, "zakaria-student"), card: hasCard(db, "zakaria-student"), user: hasUser(db, "zakaria-user") }));
  check(label + ": backups captured all touched and approved rows", count(db, "_backup_0013_students") === 3 && count(db, "_backup_0013_users") === 3 && count(db, "_backup_0013_academy_records") === 3);
  db.exec(sql);
  check(label + ": rerun is idempotent", count(db, "_backup_0013_students") === 3 && count(db, "_backup_0013_users") === 3 && count(db, "_backup_0013_academy_records") === 3 && hasStudent(db, "maqala-new-student"));
  restore(db);
  check(label + ": restore brings backed-up rows back", hasStudent(db, "maqala-old-student") && hasUser(db, "maqala-old-user") && hasCard(db, "maqala-old-student") && hasStudent(db, "zakaria-student") && hasCard(db, "zakaria-student"));
  db.close();
}

scenario("Abu Ubaida Zakaria", "group-abu-ubaida", true);
scenario("Al-Rahma Zakaria", "group-rahma", false);

console.log("\n" + passed + " checks passed, " + failures.length + " failed.");
if (failures.length) process.exitCode = 1;
