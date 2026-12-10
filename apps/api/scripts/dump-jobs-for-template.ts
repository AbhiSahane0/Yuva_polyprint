/**
 * Writes the jobs and customers the ERP holds to JSON, for
 * `docs/import-templates/fill-template.py` to pre-fill the client template
 * with.
 *
 *   npm run dump:template-data            -> apps/api/import-reports/erp-jobs.json
 *
 * Only `customerSource` makes this more than a table dump: the fill script has
 * to know whether a job's customer was named on the sheet or merely guessed
 * from the brand in its name, because a guess must never beat what the current
 * sheet says on the row itself.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { prisma } from '../src/lib/prisma.js';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '../import-reports/erp-jobs.json');

async function main(): Promise<void> {
  const jobs = await prisma.job.findMany({
    select: {
      sourceRow: true,
      jobCode: true,
      jobName: true,
      customerSource: true,
      customer: { select: { companyName: true } },
    },
    orderBy: { sourceRow: 'asc' },
  });

  const customers = await prisma.customer.findMany({
    select: {
      companyName: true,
      contactPerson: true,
      address: true,
      city: true,
      district: true,
      pincode: true,
      mobile: true,
      altPhone: true,
      email: true,
      gstNumber: true,
      isVerified: true,
    },
    orderBy: { companyName: 'asc' },
  });

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, JSON.stringify({ jobs, customers }, null, 1));
  console.log(`${jobs.length} jobs and ${customers.length} customers -> ${OUT}`);
}

await main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
