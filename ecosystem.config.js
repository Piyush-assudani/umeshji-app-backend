module.exports = {
  apps: [{
    name: 'umeshsoni-api',
    script: 'src/server.js',
    exec_mode: 'fork',
    instances: 1,
    max_memory_restart: '400M',
    kill_timeout: 10000,
    wait_ready: true,
    listen_timeout: 15000,
    env_production: { NODE_ENV: 'production' },
  }],
};
