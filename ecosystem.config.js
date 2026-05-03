module.exports = {
  apps: [
    {
      name: "premium-vvip-bot",
      /** Ensures dotenv loads `.env` from this project folder, not wherever PM2 was started */
      cwd: __dirname,
      script: "src/index.js",
      instances: 1,
      exec_mode: "fork",
      autorestart: true,
      watch: false,
      max_memory_restart: "500M",
      env: {
        NODE_ENV: "production",
      },
    },
  ],
};
