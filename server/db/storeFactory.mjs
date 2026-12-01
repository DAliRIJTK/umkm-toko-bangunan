import { MongoStore } from "./mongoStore.mjs";
import { SqliteStore } from "./sqliteStore.mjs";

export async function createStore({ dbPath, mongoUri } = {}) {
  const effectiveMongoUri = mongoUri ?? process.env.MONGODB_URI;
  if (effectiveMongoUri) {
    const mongo = new MongoStore(effectiveMongoUri);
    await mongo.init();
    return mongo;
  }
  const effectiveDbPath = dbPath ?? process.env.DB_PATH ?? "./data/notabangun.db";
  return new SqliteStore(effectiveDbPath);
}
