#!/usr/bin/env node
/**
 * Generate a scrypt password hash for TICKWISE_ADMIN_PASSWORD_HASH.
 *
 * Usage:
 *   node scripts/hash-password.mjs            (prompts hidden input)
 *   node scripts/hash-password.mjs "mypassword"
 *
 * Output format:  salt:hash   (both hex)
 * Put the whole line into the protected server setting
 * TICKWISE_ADMIN_PASSWORD_HASH and remove/ignore TICKWISE_ADMIN_PASSWORD.
 */

import { randomBytes, scryptSync } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const arg = process.argv[2];
let password = arg;

if (!password) {
  const rl = createInterface({ input: stdin, output: stdout });
  password = await rl.question("Password to hash: ");
  rl.close();
  if (!password) {
    console.error("No password given.");
    process.exit(1);
  }
}

const salt = randomBytes(16);
const hash = scryptSync(password, salt, 64);
console.log(`${salt.toString("hex")}:${hash.toString("hex")}`);
