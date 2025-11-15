#!/usr/bin/env node
const fs = require("fs");
const path = require("path");
const axios = require("axios");
const cheerio = require("cheerio");
const { stringify } = require("csv-stringify/sync");
const yargs = require("yargs/yargs");
const { hideBin } = require("yargs/helpers");

async function loadHtml(source) {
  if (/^https?:\/\//i.test(source)) {
    const res = await axios.get(source, {
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    return res.data;
  }

  return fs.readFileSync(path.resolve(source), "utf8");
}

function extractTable($) {
  const candidates = [];
  $("table").each((i, el) => {
    const headers = $(el)
      .find("th")
      .map((i, th) => $(th).text().trim())
      .get();
    const rows = $(el).find("tr").length;
    candidates.push({ el, headers, rows });
  });

  candidates.sort((a, b) => {
    const score = (c) =>
      (c.headers.length >= 4 ? 10 : 0) + Math.min(c.rows, 100);
    return score(b) - score(a);
  });

  if (candidates.length === 0) return null;
  const best = candidates[0];

  const headers = best.headers.length ? best.headers : null;
  const data = [];
  $(best.el)
    .find("tr")
    .each((i, tr) => {
      const cols = $(tr)
        .find("th,td")
        .map((i, td) => {
          return $(td).text().trim().replace(/\s+/g, " ");
        })
        .get();
      if (cols.length === 0) return;
      data.push(cols);
    });

  let finalHeaders = headers;
  let rows = data;
  if (!finalHeaders || finalHeaders.length === 0) {
    finalHeaders = rows.length ? rows[0] : [];
    rows = rows.slice(1);
  } else {
    if (rows.length && rows[0].length === finalHeaders.length) {
      const firstRow = rows[0].map((s) => s.toLowerCase());
      const match = finalHeaders.map((h) => h.toLowerCase());
      if (JSON.stringify(firstRow) === JSON.stringify(match)) {
        rows = rows.slice(1);
      }
    }
  }

  return { headers: finalHeaders, rows };
}

function cleanCell(header, cell) {
  if (!cell && cell !== 0) return "";
  const s = String(cell).trim();
  const normalized = s
    .replace(/\u00A0/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (/lat|latitude/i.test(header)) {
    const m = normalized.match(/[-+]?\d{1,3}(?:\.\d+)?/);
    return m ? m[0] : "";
  }
  if (/lon|long|longitude/i.test(header)) {
    const m = normalized.match(/[-+]?\d{1,3}(?:\.\d+)?/);
    return m ? m[0] : "";
  }

  if (/kts|mph|feet|ft|rate|altitude|speed/i.test(header)) {
    const m = normalized.match(/[-+]?\d[\d,]*\.?\d*/);
    if (m) return m[0].replace(/,/g, "");
    return normalized.replace(/,/g, "");
  }

  if (/time/i.test(header)) {
    const m = normalized.match(/\d{1,2}:\d{2}(?::\d{2})?\s*(AM|PM|am|pm)?/);
    return m ? m[0].trim() : normalized;
  }

  return normalized;
}

async function main() {
  const argv = yargs(hideBin(process.argv))
    .usage("Usage: $0 <url-or-file> [--out file.csv]")
    .demandCommand(1)
    .option("out", {
      type: "string",
      alias: "o",
      describe: "Output CSV file (defaults to stdout)",
    })
    .help().argv;

  const source = argv._[0];
  const out = argv.out;

  try {
    const html = await loadHtml(source);
    const $ = cheerio.load(html);
    const table = extractTable($);
    if (!table) {
      console.error("No table found in the provided document.");
      process.exit(2);
    }

    const reportingIdx = table.headers.findIndex((h) =>
      /reporting facility/i.test(h)
    );
    const keepCount = reportingIdx === -1 ? table.headers.length : reportingIdx;
    const origHeaders = table.headers.slice(0, keepCount);

    const courseIdx = origHeaders.findIndex((h) => /course|dir/i.test(h));
    const finalHeaders =
      courseIdx === -1
        ? origHeaders.slice()
        : (function () {
            const h = origHeaders.slice();

            h.splice(courseIdx, 1, "Direction", "CourseDeg");
            return h;
          })();

    const rowsProcessed = table.rows
      .map((row) => {
        const r = row.slice(0, keepCount);
        while (r.length < keepCount) r.push("");
        const out = [];
        for (let i = 0; i < origHeaders.length; i++) {
          const h = origHeaders[i] || "";
          const c = r[i] || "";
          if (i === courseIdx) {
            const txt = String(c).trim();
            const symbolMatch = txt.match(/[↑↓←→↖↗↘↙]/);
            const symbol = symbolMatch ? symbolMatch[0] : "";
            const degMatch = txt.match(/-?\d{1,3}(?:\.\d+)?/);
            const deg = degMatch ? degMatch[0] : "";

            const arrowMap = {
              "↑": "N",
              "↓": "S",
              "←": "W",
              "→": "E",
              "↖": "NW",
              "↗": "NE",
              "↘": "SE",
              "↙": "SW",
            };
            let directionText = "";
            if (symbol && arrowMap[symbol]) directionText = arrowMap[symbol];
            else if (deg) {
              const d = Number(deg);
              if (!isNaN(d)) {
                const sectors = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
                const idx = Math.floor(((d + 22.5) % 360) / 45);
                directionText = sectors[idx < 0 ? 0 : idx];
              }
            }

            out.push(directionText, deg);
          } else {
            out.push(cleanCell(h, c));
          }
        }
        return out;
      })

      .filter((r) => {
        const timeCell = (r[0] || "").toString();
        const latCell = (r[1] || "").toString();
        const lonCell = (r[2] || "").toString();
        const timeMatch = /\d{1,2}:\d{2}/.test(timeCell);
        const latNum = latCell !== "" && !isNaN(Number(latCell));
        const lonNum = lonCell !== "" && !isNaN(Number(lonCell));
        return timeMatch || latNum || lonNum;
      });

    const csv = stringify([finalHeaders, ...rowsProcessed], { header: false });

    if (out) {
      fs.writeFileSync(out, csv, "utf8");
      console.log(`Wrote CSV to ${out}`);
    } else {
      process.stdout.write(csv);
    }
  } catch (err) {
    console.error("Error:", err.message || err);
    process.exit(1);
  }
}

if (require.main === module) main();
