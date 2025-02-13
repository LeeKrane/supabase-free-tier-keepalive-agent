import { createClient } from "@supabase/supabase-js";
import * as dotenv from "dotenv";
import cron, { ScheduledTask } from "node-cron";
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

let isFetchingSuccessful = true;
let dailyFetchTask: ScheduledTask | null = null;
let retryFetchTask: ScheduledTask | null = null;

async function fetchData() {
  try {
    const { data, error } = await supabase.from(tableName || "").select("*");

    if (error) {
      console.error("Error fetching data:", error);
      isFetchingSuccessful = false;
      return;
    }

    console.log("Fetched data:", data);
    isFetchingSuccessful = true;
  } catch (error) {
    console.error("An unexpected error occurred:", error);
    isFetchingSuccessful = false;
  }
}

async function startDailyFetch() {
  console.log("Starting daily data fetch...");
  dailyFetchTask = cron.schedule("0 3 * * *", () => {
    console.log("Running daily data fetch...");
    fetchDataWithRetry();
  });
}

async function stopDailyFetch() {
  if (dailyFetchTask) {
    console.log("Stopping daily data fetch...");
    dailyFetchTask.stop();
    dailyFetchTask = null;
  }
}

async function fetchDataWithRetry() {
  try {
    await fetchData();

    if (isFetchingSuccessful) {
      if (retryFetchTask) {
        retryFetchTask.stop();
        retryFetchTask = null;
      }
    }
  } catch (error) {
    console.error("Initial data fetch failed. Retrying every 15 minutes...");
    isFetchingSuccessful = false;

    if (!retryFetchTask) {
      stopDailyFetch();
      retryFetchTask = cron.schedule("*/15 * * * *", async () => {
        console.log("Retrying data fetch...");
        await fetchData();

        if (isFetchingSuccessful) {
          console.log(
            "Data fetch successful after retry. Restarting daily fetch.",
          );
          retryFetchTask?.stop();
          retryFetchTask = null;
          startDailyFetch();
        }
      });
    }
  }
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

// Start the initial daily fetch
startDailyFetch();

console.log("Supabase daily fetcher started.");
