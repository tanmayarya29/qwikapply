import { PrismaClient } from '@prisma/client';
import { ScraperService } from '../src/modules/scraper/scraper.service';
import { BrowserService } from '../src/modules/browser/browser.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';
import { Logger } from '@nestjs/common';

async function testScraper() {
  const prisma = new PrismaService();
  const browser = new BrowserService(prisma);
  const scraper = new ScraperService(prisma, browser);
  
  const userId = process.env.TEST_USER_ID;
  if (!userId) throw new Error('Set TEST_USER_ID to the id of the user to run discovery for');
  
  console.log('🚀 Starting LinkedIn discovery test...');
  const results = await scraper.discoverLinkedInJobs(userId);
  console.log(`✅ Found ${results.length} jobs!`);
  
  if (results.length > 0) {
    console.log('Sample Job:');
    console.log(`- Title: ${results[0].title}`);
    console.log(`- Company: ${results[0].companyId}`); // This is ID, let's fetch name
    const company = await prisma.company.findUnique({ where: { id: results[0].companyId } });
    console.log(`- Company Name: ${company?.name}`);
  }
}

testScraper().catch(console.error);
