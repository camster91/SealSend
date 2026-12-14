export type GuestCsvEntry = {
  name: string;
  email: string;
  /** Only set when the CSV has a phone or notes value for the row. */
  phone?: string;
  notes?: string;
};

export type GuestCsvIssue = {
  row: number;
  message: string;
};

export type NormalizedGuestImport = {
  name: string;
  email: string | null;
  phone: string | null;
  notes: string | null;
};

type ExistingGuestContact = {
  email: string | null;
  phone?: string | null;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseCsvRows(input: string): Array<{ row: number; cells: string[] }> {
  const source = input.replace(/^\uFEFF/, "");
  const rows: Array<{ row: number; cells: string[] }> = [];
  let cells: string[] = [];
  let current = "";
  let inQuotes = false;
  let physicalRow = 1;
  let rowStartedAt = 1;

  const finishRow = () => {
    cells.push(current.trim());
    if (cells.some((cell) => cell.length > 0)) rows.push({ row: rowStartedAt, cells });
    cells = [];
    current = "";
  };

  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (character === '"') {
      if (inQuotes && source[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (character === "," && !inQuotes) {
      cells.push(current.trim());
      current = "";
    } else if ((character === "\n" || character === "\r") && !inQuotes) {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      finishRow();
      physicalRow += 1;
      rowStartedAt = physicalRow;
    } else {
      current += character;
      if (character === "\n") physicalRow += 1;
    }
  }

  if (current.length > 0 || cells.length > 0) finishRow();
  return rows;
}

type Columns = { name: number; email: number; phone: number; notes: number };

/** Without a header row, columns are read in this order. */
const DEFAULT_COLUMNS: Columns = { name: 0, email: 1, phone: 2, notes: 3 };

const HEADER_NAMES: Record<keyof Columns, string[]> = {
  name: ["name", "guest name", "full name"],
  email: ["email", "e-mail", "email address", "e-mail address"],
  phone: ["phone", "phone number", "mobile", "cell", "cell phone", "mobile phone"],
  notes: ["notes", "note", "comments"],
};

/** Reads the header row, in any column order. Undefined when the row isn't a header. */
function headerColumns(cells: string[]): Columns | undefined {
  const labels = cells.map((cell) => cell.trim().toLowerCase());
  const find = (key: keyof Columns) => labels.findIndex((label) => HEADER_NAMES[key].includes(label));
  const columns: Columns = { name: find("name"), email: find("email"), phone: find("phone"), notes: find("notes") };
  return columns.name >= 0 ? columns : undefined;
}

export function parseGuestCsv(
  input: string,
  existingGuests: GuestCsvEntry[] = [],
): { guests: GuestCsvEntry[]; issues: GuestCsvIssue[] } {
  const rows = parseCsvRows(input);
  const guests: GuestCsvEntry[] = [];
  const issues: GuestCsvIssue[] = [];
  const existingEmails = new Set(
    existingGuests.map((guest) => guest.email.trim().toLowerCase()).filter(Boolean),
  );
  const importedEmails = new Set<string>();

  const header = rows.length > 0 ? headerColumns(rows[0].cells) : undefined;
  const columns = header ?? DEFAULT_COLUMNS;
  const cell = (cells: string[], at: number) => (at >= 0 ? cells[at]?.trim() ?? "" : "");

  for (const [index, row] of rows.entries()) {
    if (index === 0 && header) continue;
    const name = cell(row.cells, columns.name);
    const email = cell(row.cells, columns.email).toLowerCase();
    const phone = cell(row.cells, columns.phone);
    const notes = cell(row.cells, columns.notes);

    if (!name) {
      issues.push({ row: row.row, message: "Guest name is required." });
      continue;
    }
    if (email && !EMAIL_PATTERN.test(email)) {
      issues.push({ row: row.row, message: "Enter a valid email address or leave it blank." });
      continue;
    }
    if (email && existingEmails.has(email)) {
      issues.push({ row: row.row, message: `Email ${email} is already on the guest list.` });
      continue;
    }
    if (email && importedEmails.has(email)) {
      issues.push({ row: row.row, message: `Email ${email} is repeated in this import.` });
      continue;
    }

    guests.push({ name, email, ...(phone ? { phone } : {}), ...(notes ? { notes } : {}) });
    if (email) importedEmails.add(email);
  }

  return { guests, issues };
}

type PhoneCheck = (phone: string) => { valid: boolean; formatted?: string; error?: string };

/**
 * Server side of a bulk import: one bad email or phone drops that value for its row, with a
 * warning, instead of rejecting the whole import.
 */
export function normalizeGuestImportRows(
  rows: Array<{ name: string; email?: string; phone?: string; notes?: string }>,
  checkPhone: PhoneCheck,
  checkEmail: (email: string) => boolean = (email) => EMAIL_PATTERN.test(email),
): { guests: NormalizedGuestImport[]; errors: Array<{ index: number; message: string }> } {
  const errors: Array<{ index: number; message: string }> = [];
  const guests = rows.map((row, index) => {
    const name = row.name.trim();
    let email = row.email?.toLowerCase().trim() || null;
    if (email && !checkEmail(email)) {
      errors.push({ index, message: `Invalid email for ${name}, added without it` });
      email = null;
    }
    let phone: string | null = null;
    if (row.phone?.trim()) {
      const result = checkPhone(row.phone);
      if (result.valid && result.formatted) {
        phone = result.formatted;
      } else {
        errors.push({ index, message: `Invalid phone number for ${name}: ${result.error ?? "Invalid phone number"}` });
      }
    }
    return { name, email, phone, notes: row.notes?.trim() || null };
  });
  return { guests, errors };
}

export function deduplicateGuestImport(
  candidates: NormalizedGuestImport[],
  existingContacts: ExistingGuestContact[],
): {
  accepted: NormalizedGuestImport[];
  duplicates: Array<{ name: string; reason: string }>;
} {
  const seenEmails = new Set(
    existingContacts.map((guest) => guest.email?.trim().toLowerCase()).filter((value): value is string => Boolean(value)),
  );
  const seenPhones = new Set(
    existingContacts.map((guest) => guest.phone?.trim()).filter((value): value is string => Boolean(value)),
  );
  const accepted: NormalizedGuestImport[] = [];
  const duplicates: Array<{ name: string; reason: string }> = [];

  for (const guest of candidates) {
    const emailKey = guest.email?.trim().toLowerCase() || null;
    const phoneKey = guest.phone?.trim() || null;
    if (emailKey && seenEmails.has(emailKey)) {
      duplicates.push({ name: guest.name, reason: `Email ${guest.email} is already on this guest list` });
      continue;
    }
    if (phoneKey && seenPhones.has(phoneKey)) {
      duplicates.push({ name: guest.name, reason: `Phone ${guest.phone} is already on this guest list` });
      continue;
    }

    accepted.push(guest);
    if (emailKey) seenEmails.add(emailKey);
    if (phoneKey) seenPhones.add(phoneKey);
  }

  return { accepted, duplicates };
}
