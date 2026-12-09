const PDF_SIZE_LIMIT = 10 * 1024 * 1024;
const PDF_PAGE_LIMIT = 20;
const positions = {
  F: "F", FORWARD: "F",
  D: "D", DEFENSE: "D", DEFENCE: "D", DEFENSEMAN: "D", DEFENCEMAN: "D",
  G: "G", GOALIE: "G", GOALTENDER: "G",
};
const grades = {
  FR: 9, FRESHMAN: 9,
  SO: 10, SOPHOMORE: 10,
  JR: 11, JUNIOR: 11,
  SR: 12, SENIOR: 12,
};

let pdfJsPromise;

function normalizeToken(value) {
  return String(value ?? "").trim().replace(/[.:]$/, "").toUpperCase();
}

function normalizeGrade(value) {
  const token = normalizeToken(value);
  if (Object.hasOwn(grades, token)) return grades[token];
  return /^\d{1,2}$/.test(token) && Number(token) >= 1 && Number(token) <= 12
    ? Number(token)
    : null;
}

function normalizePosition(value) {
  return positions[normalizeToken(value)] || null;
}

function normalizeJersey(value) {
  const token = normalizeToken(value).replace(/^#/, "");
  return /^\d{1,2}$/.test(token) && Number(token) <= 99 ? token : null;
}

function headerField(value) {
  const token = normalizeToken(value);
  if (["NO", "NUM", "NUMBER", "JERSEY", "#"].includes(token)) return "jerseyNumber";
  if (["NAME", "PLAYER"].includes(token)) return "name";
  if (["POS", "POSITION"].includes(token)) return "position";
  if (["GR", "GRADE", "YR", "YEAR"].includes(token)) return "grade";
  return null;
}

function detectColumns(lines) {
  for (const line of lines) {
    const fields = line.split(/\s+/).map(headerField).filter(Boolean);
    if (fields.includes("name") && fields.includes("grade") && new Set(fields).size === fields.length) {
      return fields;
    }
  }
  return ["jerseyNumber", "name", "position", "grade"];
}

function takeField(tokens, field, fromEnd) {
  const value = fromEnd ? tokens.at(-1) : tokens[0];
  const normalized = field === "grade" ? normalizeGrade(value)
    : field === "position" ? normalizePosition(value)
      : normalizeJersey(value);
  if (normalized === null) return null;
  if (fromEnd) tokens.pop();
  else tokens.shift();
  return String(normalized);
}

export function parseMshslRosterLines(lines) {
  const cleanLines = lines.map((line) => String(line ?? "").replace(/\s+/g, " ").trim()).filter(Boolean);
  const columns = detectColumns(cleanLines);
  const nameIndex = columns.indexOf("name");
  if (nameIndex < 0) return [];

  const players = [];
  const seen = new Set();
  for (const source of cleanLines) {
    if (source.split(/\s+/).some((token) => headerField(token) === "name")
      && source.split(/\s+/).some((token) => headerField(token) === "grade")) continue;

    const tokens = source.split(/\s+/);
    const row = { source, fullName: "", jerseyNumber: "", position: "", grade: "" };
    let valid = true;
    for (const field of columns.slice(0, nameIndex)) {
      const value = takeField(tokens, field, false);
      if (value === null) { valid = false; break; }
      row[field] = value;
    }
    if (!valid) continue;
    for (const field of columns.slice(nameIndex + 1).reverse()) {
      const value = takeField(tokens, field, true);
      if (value === null) { valid = false; break; }
      row[field] = value;
    }
    if (!valid || tokens.length < 2 || !row.grade || (!row.jerseyNumber && !row.position)) continue;

    row.fullName = tokens.join(" ").replace(/\s+,/, ",").trim();
    const key = `${row.fullName.toLowerCase()}|${row.jerseyNumber}|${row.grade}`;
    if (!seen.has(key)) {
      seen.add(key);
      players.push(row);
    }
  }
  return players;
}

async function loadPdfJs() {
  if (!pdfJsPromise) {
    const isBrowser = typeof window !== "undefined";
    const modulePath = isBrowser ? "/vendor/pdfjs/pdf.mjs" : "pdfjs-dist/legacy/build/pdf.mjs";
    pdfJsPromise = import(modulePath).then((pdfjs) => {
      if (isBrowser) pdfjs.GlobalWorkerOptions.workerSrc = "/vendor/pdfjs/pdf.worker.mjs";
      return pdfjs;
    }).catch((error) => {
      pdfJsPromise = null;
      throw error;
    });
  }
  return pdfJsPromise;
}

function pageLines(items) {
  const lines = [];
  for (const item of items) {
    const text = String(item.str || "").trim();
    if (!text) continue;
    const x = Number(item.transform?.[4] || 0);
    const y = Number(item.transform?.[5] || 0);
    let line = lines.find((candidate) => Math.abs(candidate.y - y) <= 2);
    if (!line) {
      line = { y, parts: [] };
      lines.push(line);
    }
    line.parts.push({ x, text });
  }
  return lines
    .sort((a, b) => b.y - a.y)
    .map((line) => line.parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(" "));
}

export async function readMshslRosterPdf(file) {
  if (!file || (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name || ""))) {
    throw new Error("Choose a PDF file.");
  }
  if (file.size > PDF_SIZE_LIMIT) throw new Error("Choose a PDF no larger than 10 MB.");

  const pdfjs = await loadPdfJs();
  const task = pdfjs.getDocument({
    data: await file.arrayBuffer(),
    isEvalSupported: false,
    disableWorker: typeof window === "undefined",
  });
  const pdf = await task.promise;
  try {
    if (pdf.numPages > PDF_PAGE_LIMIT) throw new Error("Import a PDF with no more than 20 pages.");
    const lines = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      lines.push(...pageLines(content.items));
      page.cleanup();
    }
    const players = parseMshslRosterLines(lines);
    if (!players.length) {
      throw new Error("No MSHSL player rows were found. Scanned PDFs are not supported in this phase.");
    }
    return { lines, players };
  } finally {
    await pdf.destroy();
  }
}
