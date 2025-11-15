# FlightAware Tracklog Scrapper

Small Node.js script to extract the main tracklog table from a FlightAware page and write it as CSV.

Prerequisites

- Node.js 14+ installed

Install

1. In the project root run:

   npm install

Usage

- Scrape a remote URL and print CSV to stdout:

  node src/scrape.js "https://flightaware.com/.../tracklog" --out result.csv

Notes

- The script picks the most likely table using a few heuristics (header count and row count). If it picks the wrong table, open an issue or tweak `index.js`.
