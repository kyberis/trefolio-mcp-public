import { ensureTable } from "@trefolio/platform";

/** Local only: creates the single table in DynamoDB Local (prod tables are created by trefolio-blueprint). */
const table = process.env.DYNAMODB_TABLE ?? "trefolio-mcp";
await ensureTable({ table, endpoint: process.env.DYNAMODB_ENDPOINT, region: process.env.AWS_REGION ?? "eu-west-1" });
console.log(`table ${table} ready`);
