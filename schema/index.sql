-- Parse/index store. Mirrors schema/types.ts (DocumentMeta, PageRecord, Chunk, WordBox).
-- Offsets everywhere are into doc_text.text for that (docId, docVersion).

CREATE TABLE documents (
  docId TEXT NOT NULL,
  docVersion TEXT NOT NULL,
  contentHash TEXT NOT NULL UNIQUE,
  title TEXT, product TEXT, productCode TEXT, applicationNumber TEXT, market TEXT,
  docType TEXT NOT NULL, section TEXT, sequence TEXT, submissionDate TEXT,
  approvalStatus TEXT, status TEXT, ectdOperation TEXT, leafId TEXT, modifiesLeafId TEXT,
  protocolNo TEXT, studyNo TEXT,
  referencesSequences TEXT NOT NULL DEFAULT '[]',   -- JSON array
  paths TEXT NOT NULL,                              -- JSON array; >1 entry = deduped copies
  pageCount INTEGER NOT NULL,
  ocr INTEGER NOT NULL,                             -- 0/1
  ocrPages TEXT NOT NULL DEFAULT '[]',              -- JSON array
  parseStatus TEXT NOT NULL CHECK (parseStatus IN ('ok','failed')),
  parseError TEXT,
  PRIMARY KEY (docId, docVersion)
);

CREATE TABLE doc_text (
  docId TEXT NOT NULL, docVersion TEXT NOT NULL,
  text TEXT NOT NULL,                               -- pages joined with \f
  PRIMARY KEY (docId, docVersion)
);

CREATE TABLE pages (
  docId TEXT NOT NULL, docVersion TEXT NOT NULL, page INTEGER NOT NULL,
  charStart INTEGER NOT NULL, charEnd INTEGER NOT NULL,
  imagePath TEXT NOT NULL, width REAL NOT NULL, height REAL NOT NULL,
  textSource TEXT NOT NULL CHECK (textSource IN ('native','ocr','none')),
  PRIMARY KEY (docId, docVersion, page)
);

CREATE TABLE chunks (
  id TEXT PRIMARY KEY,
  docId TEXT NOT NULL, docVersion TEXT NOT NULL, page INTEGER NOT NULL,
  charStart INTEGER NOT NULL, charEnd INTEGER NOT NULL,
  text TEXT NOT NULL,
  bbox TEXT                                          -- JSON [x0,y0,x1,y1], PDF points, top-left origin
);
CREATE INDEX chunks_doc ON chunks (docId, docVersion, page);

CREATE TABLE words (
  docId TEXT NOT NULL, docVersion TEXT NOT NULL, page INTEGER NOT NULL, idx INTEGER NOT NULL,
  text TEXT NOT NULL, charStart INTEGER NOT NULL, charEnd INTEGER NOT NULL,
  x0 REAL NOT NULL, y0 REAL NOT NULL, x1 REAL NOT NULL, y1 REAL NOT NULL,
  PRIMARY KEY (docId, docVersion, page, idx)
);
CREATE INDEX words_span ON words (docId, docVersion, charStart);

-- Files that never became documents (corrupt, unreadable). The batch continues past them.
CREATE TABLE parse_failures (
  path TEXT PRIMARY KEY, contentHash TEXT, docId TEXT, error TEXT NOT NULL
);

-- Lifecycle backbones, one row per leaf per sequence (includes fileless delete leaves).
CREATE TABLE ectd_leaves (
  applicationNumber TEXT NOT NULL, sequence TEXT NOT NULL, leafId TEXT NOT NULL,
  operation TEXT NOT NULL CHECK (operation IN ('new','replace','append','delete')),
  modifiedLeafId TEXT, section TEXT, title TEXT, href TEXT,
  PRIMARY KEY (applicationNumber, sequence, leafId)
);

-- BM25 retrieval over chunk text.
CREATE VIRTUAL TABLE chunks_fts USING fts5 (text, content='chunks', content_rowid='rowid', tokenize='porter unicode61');
