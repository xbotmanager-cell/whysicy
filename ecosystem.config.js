module.exports = {
  apps: [{
    name: "tg-bot",
    script: "./index.js",
    node_args: "--expose-gc --max-old-space-size=7500",

    watch: false,

    autorestart: true,
    restart_delay: 5000,

    max_restarts: 10,
    min_uptime: "10s",
    max_memory_restart: "7200M",

    env: {
      NODE_ENV: "production",
      RESTART_COUNT: "0"
    },

    error_file: "./logs/error.log",
    out_file: "./logs/output.log",

    log_date_format: "YYYY-MM-DD HH:mm:ss",
    combine_logs: true,
    time: true
  }]
};