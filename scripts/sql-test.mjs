// Runs a supabase/tests/*.sql file on PGlite (PostgreSQL in WebAssembly) when
// Docker or a local PostgreSQL is not available. Emulates the psql features
// those files use: \ir, \gset, \set, \echo and :'var' / :var substitution.
//
//   npm install --no-save @electric-sql/pglite@0.3
//   node scripts/sql-test.mjs supabase/tests/room_roles_audit.sql vmeste_roles_test
//
// The second argument is the disposable database name the file checks for.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const [file, dbname] = process.argv.slice(2);
const db = new PGlite();
const vars = new Map();

function quoteLiteral(value) {
  return `'${String(value).replaceAll("'", "''")}'`;
}

/** Split into {sql, gset} statements and {meta} commands, substituting vars. */
function* split(text) {
  let buf = "";
  let i = 0;
  let quote = null; // "'" | '"' | "$tag$"
  const flush = (gset = false) => {
    const sql = buf.trim();
    buf = "";
    return sql ? { sql, gset } : null;
  };
  while (i < text.length) {
    const ch = text[i];
    if (quote) {
      if (quote.startsWith("$")) {
        if (text.startsWith(quote, i)) {
          buf += quote;
          i += quote.length;
          quote = null;
          continue;
        }
      } else if (ch === quote) {
        if (text[i + 1] === quote) {
          buf += ch + ch;
          i += 2;
          continue;
        }
        quote = null;
      }
      buf += ch;
      i++;
      continue;
    }
    if (ch === "-" && text[i + 1] === "-") {
      const end = text.indexOf("\n", i);
      i = end === -1 ? text.length : end;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      buf += ch;
      i++;
      continue;
    }
    if (ch === "$") {
      const m = /^\$[A-Za-z_]*\$/.exec(text.slice(i));
      if (m) {
        quote = m[0];
        buf += m[0];
        i += m[0].length;
        continue;
      }
    }
    if (ch === "\\") {
      const end = text.indexOf("\n", i);
      const line = text.slice(i, end === -1 ? text.length : end).trim();
      i = end === -1 ? text.length : end;
      if (line.startsWith("\\gset")) {
        const s = flush(true);
        if (s) yield s;
      } else {
        const s = flush();
        if (s) yield s;
        yield { meta: line };
      }
      continue;
    }
    if (ch === ":" && text[i + 1] !== ":" && text[i - 1] !== ":") {
      const m = /^:'([A-Za-z_][A-Za-z0-9_]*)'/.exec(text.slice(i));
      if (m && vars.has(m[1])) {
        buf += quoteLiteral(vars.get(m[1]));
        i += m[0].length;
        continue;
      }
      const r = /^:([A-Za-z_][A-Za-z0-9_]*)/.exec(text.slice(i));
      if (r && vars.has(r[1])) {
        buf += vars.get(r[1]);
        i += r[0].length;
        continue;
      }
    }
    if (ch === ";") {
      const s = flush();
      if (s) yield s;
      i++;
      continue;
    }
    buf += ch;
    i++;
  }
  const s = flush();
  if (s) yield s;
}

async function runFile(path) {
  // Substitution needs current vars, so split lazily statement by statement.
  const text = readFileSync(path, "utf8");
  for (const item of split(text)) {
    if (item.meta) {
      const [cmd, ...args] = item.meta.split(/\s+/);
      if (cmd === "\\ir") await runFile(resolve(dirname(path), args.join(" ")));
      else if (cmd === "\\echo") console.log(args.join(" ").replace(/^'|'$/g, ""));
      else if (cmd === "\\set") vars.set(args[0], args.slice(1).join(" "));
      else throw new Error(`Unsupported meta ${cmd}`);
      continue;
    }
    const sql = item.sql.replaceAll("current_database()", quoteLiteral(dbname));
    try {
      const res = await db.query(sql);
      if (item.gset) {
        const row = res.rows[0];
        if (!row) throw new Error("\\gset returned no rows");
        for (const [k, v] of Object.entries(row))
          vars.set(k, typeof v === "object" && v !== null ? JSON.stringify(v) : v);
      }
    } catch (error) {
      console.error(`FAILED in ${path}:\n${sql.slice(0, 600)}\n→ ${error.message}`);
      process.exit(1);
    }
  }
}

await runFile(resolve(file));
console.log(`OK ${file}`);
