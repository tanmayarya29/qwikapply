import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function main() {
  console.log('🧹 Cleaning up dummy data...');

  // 1. Delete seeded logs
  const logsDeleted = await prisma.automationLog.deleteMany({
    where: {
      OR: [
        { details: { contains: 'Stripe' } },
        { details: { contains: 'Amazon' } },
        { details: { contains: 'atsScore' } },
      ]
    }
  });
  console.log(`  ✅ Deleted ${logsDeleted.count} dummy automation logs`);

  // 2. Delete seeded jobs
  const jobsDeleted = await prisma.jobListing.deleteMany({
    where: {
      url: {
        contains: 'careers.google.com'
      }
    }
  });
  console.log(`  ✅ Deleted dummy job listings`);
  
  // 3. Delete "Unknown" jobs (likely failed scrapes)
  const unknownJobs = await prisma.jobListing.deleteMany({
    where: {
      company: {
        name: 'Unknown'
      }
    }
  });
  console.log(`  ✅ Deleted ${unknownJobs.count} "Unknown" job listings`);

  console.log('✨ Cleanup complete.');
}

main()
  .catch(console.error)
  .finally(() => prisma.$disconnect());
