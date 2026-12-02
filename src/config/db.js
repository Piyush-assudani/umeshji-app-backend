const mongoose = require('mongoose');
const cfg = require('./index');

let memServer = null;

async function connectDb() {
  let uri = cfg.mongoUri;
  if (!uri && !cfg.isProd) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    memServer = await MongoMemoryServer.create();
    uri = memServer.getUri('umeshsoni');
    console.log('[db] using in-memory MongoDB (dev only)');
  }
  mongoose.set('strictQuery', true);
  await mongoose.connect(uri, {
    maxPoolSize: 50,
    minPoolSize: 5,
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
    autoIndex: true,
  });
  return mongoose;
}

async function stopDb() {
  await mongoose.disconnect();
  if (memServer) {
    await memServer.stop();
    memServer = null;
  }
}

module.exports = { connectDb, stopDb };
