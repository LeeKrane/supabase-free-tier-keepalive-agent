import { createClient } from "@supabase/supabase-js";
import * as dotenv from "dotenv";
import express from "express";

dotenv.config();

const supabaseUrl = process.env.SUPABASE_URL;
const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
const tableName = process.env.SUPABASE_TABLE_NAME;
const port = process.env.PORT || 3000;

if (!supabaseUrl || !supabaseAnonKey || !tableName) {
  console.error("Missing Supabase credentials or table name in .env file.");
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseAnonKey);

const targetTable: string = tableName;

const DEFAULT_FETCH_TIME = "03:00";
const DEFAULT_JITTER_MINUTES = 15;
const DEFAULT_RETRY_INTERVAL_MINUTES = 15;
const MAX_JITTER_MINUTES = 29;
const MINUTE_MS = 60_000;

interface TimeOfDay {
  hour: number;
  minute: number;
}

function parseFetchTime(raw: string | undefined): TimeOfDay {
  const value = (raw ?? DEFAULT_FETCH_TIME).trim();
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value);

  if (!match) {
    console.error(
      `Invalid FETCH_TIME "${value}". Expected HH:MM in 24-hour format, e.g. "03:00".`,
    );
    process.exit(1);
  }

  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function parseMinutes(
  raw: string | undefined,
  label: string,
  fallback: number,
  bounds: { min?: number; max?: number } = {},
): number {
  if (raw === undefined || raw.trim() === "") {
    return fallback;
  }

  const value = Number(raw.trim());

  if (!Number.isFinite(value) || value < 0) {
    console.error(
      `Invalid ${label} "${raw}". Expected a non-negative number of minutes.`,
    );
    process.exit(1);
  }

  if (bounds.max !== undefined && value > bounds.max) {
    console.warn(
      `${label} of ${value} exceeds the maximum of ${bounds.max} minutes. Clamping to ${bounds.max}.`,
    );
    return bounds.max;
  }

  if (bounds.min !== undefined && value < bounds.min) {
    console.warn(
      `${label} of ${value} is below the minimum of ${bounds.min} minutes. Raising to ${bounds.min}.`,
    );
    return bounds.min;
  }

  return value;
}

const fetchTime = parseFetchTime(process.env.FETCH_TIME);
const jitterMinutes = parseMinutes(
  process.env.FETCH_JITTER_MINUTES,
  "FETCH_JITTER_MINUTES",
  DEFAULT_JITTER_MINUTES,
  { max: MAX_JITTER_MINUTES },
);
const retryIntervalMinutes = parseMinutes(
  process.env.RETRY_INTERVAL_MINUTES,
  "RETRY_INTERVAL_MINUTES",
  DEFAULT_RETRY_INTERVAL_MINUTES,
  { min: 1 },
);

const jitterMs = Math.round(jitterMinutes * MINUTE_MS);
const retryIntervalMs = Math.round(retryIntervalMinutes * MINUTE_MS);

let isFetchingSuccessful = true;
let consecutiveFailures = 0;
let activeTimer: NodeJS.Timeout | null = null;

function nextRunAt(now: Date): Date {
  const target = new Date(now);
  target.setHours(fetchTime.hour, fetchTime.minute, 0, 0);

  while (target.getTime() - jitterMs <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }

  const offset =
    jitterMs === 0 ? 0 : Math.round((Math.random() * 2 - 1) * jitterMs);

  return new Date(target.getTime() + offset);
}

function formatDuration(ms: number): string {
  const totalMinutes = Math.round(ms / MINUTE_MS);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;

  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

async function fetchData(): Promise<boolean> {
  try {
    const { data, error } = await supabase
      .from(targetTable)
      .select("*")
      .limit(5);

    if (error) {
      console.error("Error fetching data:", error);
      isFetchingSuccessful = false;
      return false;
    }

    console.log("Fetched data:", data);
    isFetchingSuccessful = true;
    return true;
  } catch (error) {
    console.error("An unexpected error occurred:", error);
    isFetchingSuccessful = false;
    return false;
  }
}

function scheduleRun(delayMs: number, label: string): void {
  if (activeTimer) {
    clearTimeout(activeTimer);
  }

  const runAt = new Date(Date.now() + delayMs);
  activeTimer = setTimeout(() => {
    void runFetchCycle();
  }, delayMs);

  console.log(
    `Next ${label} fetch at ${runAt.toISOString()} (in ${formatDuration(delayMs)}).`,
  );
}

function scheduleNextDailyRun(): void {
  const now = new Date();
  const runAt = nextRunAt(now);

  scheduleRun(Math.max(0, runAt.getTime() - now.getTime()), "scheduled");
}

async function runFetchCycle(): Promise<void> {
  const succeeded = await fetchData();

  if (succeeded) {
    if (consecutiveFailures > 0) {
      console.log(
        `Fetch recovered after ${consecutiveFailures} failed attempt(s).`,
      );
      consecutiveFailures = 0;
    }

    scheduleNextDailyRun();
    return;
  }

  consecutiveFailures += 1;
  console.error(
    `Fetch failed (${consecutiveFailures} in a row). Retrying in ${retryIntervalMinutes} minute(s).`,
  );
  scheduleRun(retryIntervalMs, "retry");
}

// Uptime Kuma endpoint
const app = express();

app.get("/health", (req, res) => {
  if (isFetchingSuccessful) {
    res.status(200).send("OK");
  } else {
    res.status(500).send("Error");
  }
});

app.listen(port, () => {
  console.log(`Uptime Kuma health check listening on port ${port}`);
});

const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

console.log(
  `Supabase daily fetcher started. Target ${String(fetchTime.hour).padStart(2, "0")}:${String(
    fetchTime.minute,
  ).padStart(2, "0")} ${timezone}, jitter +/-${jitterMinutes}m, retry every ${retryIntervalMinutes}m.`,
);

void runFetchCycle();
