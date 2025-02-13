const http = require("http");

const options = {
  host: "localhost",
  port: process.env.PORT || 3000,
  path: "/health",
  timeout: 2000,
};

const request = http.request(options, (res) => {
  if (res.statusCode === 200) {
    process.exit(0);
  } else {
    console.error(`Health check failed with status code: ${res.statusCode}`);
    process.exit(1);
  }
});

request.on("error", (err) => {
  console.error(`Health check error: ${err.message}`);
  process.exit(1);
});

request.end();
