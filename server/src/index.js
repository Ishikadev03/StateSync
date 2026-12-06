import dns from 'node:dns';
dns.setServers(['8.8.8.8', '1.1.1.1']);

import 'dotenv/config';
import { connectDatabase } from './config/db.js';
import { seedDemoData } from './utils/seed.js';
import { createApp } from './app.js';

const PORT = process.env.PORT || 5000;
const app = createApp();

async function start() {
  try {
    await connectDatabase();
    await seedDemoData();
    app.listen(PORT, () => {
      console.log(`StateSync server listening on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('Failed to start server:', err);
    process.exit(1);
  }
}

start();
