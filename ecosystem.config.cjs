module.exports = {
  apps: [
    {
      name: 'the-archive',
      script: 'npx',
      args: 'wrangler pages dev dist --d1=DB --kv=KV --r2=R2 --ip 0.0.0.0 --port 3000',
      env: {
        NODE_ENV: 'development',
        PORT: 3000,
      },
      watch: false,
      instances: 1,
      exec_mode: 'fork',
    },
  ],
};
