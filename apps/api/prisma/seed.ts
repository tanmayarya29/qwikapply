import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

async function main() {
  console.log('Seeding QwikApply database...');

  // 1. Create user (credentials come from the environment; never hardcoded)
  const email = process.env.SEED_USER_EMAIL || 'demo@qwikapply.local';
  const password = process.env.SEED_USER_PASSWORD;
  if (!password) {
    throw new Error('SEED_USER_PASSWORD must be set to seed the demo user');
  }
  const user = await prisma.user.upsert({
    where: { email },
    update: { role: 'admin' },
    create: {
      email,
      name: 'Demo User',
      role: 'admin',
      password: bcrypt.hashSync(password, 12),
    },
  });
  console.log(`  ✅ User: ${user.name} (${user.email})`);

  // 2. Job Preferences
  await prisma.jobPreference.upsert({
    where: { userId: user.id },
    update: {},
    create: {
      userId: user.id,
      keywords: ['Software Engineer', 'SDE', 'Backend Engineer', 'Full Stack'],
      synonymMap: { 'SDE': ['SWE', 'Software Engineer', 'Software Developer'], 'Backend': ['Server-side', 'API Engineer'] },
      experienceLevel: 'mid',
      locations: ['Bangalore', 'Remote', 'Hyderabad'],
      remoteOnly: false,
      salaryMin: 2000000,
      salaryMax: 5000000,
      salaryCurrency: 'INR',
      platforms: ['linkedin', 'greenhouse', 'lever', 'workday'],
    },
  });
  console.log('  ✅ Job Preferences configured');

  // 3. Companies
  const companies = [
    { name: 'Google', domain: 'google.com', industry: 'Technology', size: 'enterprise', employeeCount: 180000, foundedYear: 1998, headquarters: 'Mountain View, CA', stabilityScore: 95, hiringTrend: 'stable', glassdoorRating: 4.4, careerPageUrl: 'https://careers.google.com' },
    { name: 'Microsoft', domain: 'microsoft.com', industry: 'Technology', size: 'enterprise', employeeCount: 220000, foundedYear: 1975, headquarters: 'Redmond, WA', stabilityScore: 97, hiringTrend: 'growing', glassdoorRating: 4.3, careerPageUrl: 'https://careers.microsoft.com' },
    { name: 'Amazon', domain: 'amazon.com', industry: 'Technology', size: 'enterprise', employeeCount: 1500000, foundedYear: 1994, headquarters: 'Seattle, WA', stabilityScore: 90, hiringTrend: 'stable', glassdoorRating: 3.9, careerPageUrl: 'https://www.amazon.jobs' },
    { name: 'Stripe', domain: 'stripe.com', industry: 'Fintech', size: 'large', employeeCount: 8000, foundedYear: 2010, headquarters: 'San Francisco, CA', stabilityScore: 88, hiringTrend: 'growing', glassdoorRating: 4.2, careerPageUrl: 'https://stripe.com/jobs' },
    { name: 'Razorpay', domain: 'razorpay.com', industry: 'Fintech', size: 'mid', employeeCount: 3000, foundedYear: 2014, headquarters: 'Bangalore, India', stabilityScore: 80, hiringTrend: 'growing', glassdoorRating: 3.8, careerPageUrl: 'https://razorpay.com/careers' },
    { name: 'Flipkart', domain: 'flipkart.com', industry: 'E-commerce', size: 'large', employeeCount: 30000, foundedYear: 2007, headquarters: 'Bangalore, India', stabilityScore: 85, hiringTrend: 'stable', glassdoorRating: 4.0, careerPageUrl: 'https://www.flipkartcareers.com' },
    { name: 'Atlassian', domain: 'atlassian.com', industry: 'Technology', size: 'large', employeeCount: 12000, foundedYear: 2002, headquarters: 'Sydney, Australia', stabilityScore: 92, hiringTrend: 'growing', glassdoorRating: 4.3, careerPageUrl: 'https://www.atlassian.com/company/careers' },
    { name: 'Databricks', domain: 'databricks.com', industry: 'Data/AI', size: 'large', employeeCount: 7000, foundedYear: 2013, headquarters: 'San Francisco, CA', stabilityScore: 85, hiringTrend: 'growing', glassdoorRating: 4.5, careerPageUrl: 'https://www.databricks.com/company/careers' },
  ];

  const companyRecords: any[] = [];
  for (const c of companies) {
    const rec = await prisma.company.upsert({
      where: { domain: c.domain },
      update: c,
      create: c,
    });
    companyRecords.push(rec);
  }
  console.log(`  ✅ ${companyRecords.length} companies seeded`);

  // 4. Job Listings
  const jobs = [
    { companyIdx: 0, title: 'Software Engineer III', platform: 'greenhouse', location: 'Bangalore, India', salary: '₹30–50L', url: 'https://careers.google.com/jobs/swe3-blr-001' },
    { companyIdx: 0, title: 'Backend Engineer, Cloud', platform: 'greenhouse', location: 'Hyderabad, India', salary: '₹35–55L', url: 'https://careers.google.com/jobs/be-cloud-hyd-001' },
    { companyIdx: 1, title: 'Software Engineer II', platform: 'workday', location: 'Bangalore, India', salary: '₹25–40L', url: 'https://careers.microsoft.com/jobs/swe2-blr-001' },
    { companyIdx: 2, title: 'SDE II', platform: 'workday', location: 'Bangalore, India', salary: '₹28–45L', url: 'https://www.amazon.jobs/sde2-blr-001' },
    { companyIdx: 3, title: 'Backend Engineer', platform: 'lever', location: 'Remote', salary: '$140–180k', url: 'https://stripe.com/jobs/be-remote-001' },
    { companyIdx: 4, title: 'Software Engineer, Payments', platform: 'greenhouse', location: 'Bangalore, India', salary: '₹20–35L', url: 'https://razorpay.com/careers/swe-payments-001' },
    { companyIdx: 5, title: 'Full Stack Engineer', platform: 'custom', location: 'Bangalore, India', salary: '₹22–38L', url: 'https://www.flipkartcareers.com/fse-blr-001' },
    { companyIdx: 6, title: 'Senior Software Engineer', platform: 'greenhouse', location: 'Remote (India)', salary: '₹35–55L', url: 'https://www.atlassian.com/careers/sse-remote-001' },
    { companyIdx: 7, title: 'Software Engineer, Platform', platform: 'lever', location: 'Bangalore, India', salary: '₹40–60L', url: 'https://www.databricks.com/careers/swe-platform-001' },
    { companyIdx: 1, title: 'Full Stack Engineer', platform: 'workday', location: 'Remote', salary: '₹30–50L', url: 'https://careers.microsoft.com/jobs/fse-remote-001' },
  ];

  const jobRecords: any[] = [];
  for (const j of jobs) {
    const rec = await prisma.jobListing.upsert({
      where: { url: j.url },
      update: {},
      create: {
        companyId: companyRecords[j.companyIdx].id,
        title: j.title,
        url: j.url,
        platform: j.platform,
        location: j.location,
        salary: j.salary,
        description: `${j.title} role at ${companyRecords[j.companyIdx].name}. Looking for experienced engineers to build scalable systems.`,
      },
    });
    jobRecords.push(rec);
  }
  console.log(`  ✅ ${jobRecords.length} job listings seeded`);

  // 5. Applications (various states)
  // status is the user-facing lifecycle; state is a valid AppState consistent with it
  const appStatuses = [
    { jobIdx: 0, status: 'interview', matchScore: 92, state: 'tracking', appliedDaysAgo: 5 },
    { jobIdx: 1, status: 'submitted', matchScore: 88, state: 'submitted', appliedDaysAgo: 2 },
    { jobIdx: 2, status: 'submitted', matchScore: 85, state: 'submitted', appliedDaysAgo: 3 },
    { jobIdx: 3, status: 'rejected', matchScore: 78, state: 'tracking', appliedDaysAgo: 10 },
    { jobIdx: 4, status: 'submitted', matchScore: 95, state: 'submitted', appliedDaysAgo: 1 },
    { jobIdx: 5, status: 'matched', matchScore: 82, state: 'matched', appliedDaysAgo: 0 },
    { jobIdx: 6, status: 'matched', matchScore: 76, state: 'matched', appliedDaysAgo: 0 },
    { jobIdx: 7, status: 'submitted', matchScore: 90, state: 'submitted', appliedDaysAgo: 1 },
    { jobIdx: 8, status: 'interview', matchScore: 94, state: 'tracking', appliedDaysAgo: 7 },
    { jobIdx: 9, status: 'failed', matchScore: 87, state: 'failed', appliedDaysAgo: 0 },
  ];

  for (const app of appStatuses) {
    const now = new Date();
    const applied = app.appliedDaysAgo > 0 && app.state !== 'failed' ? new Date(now.getTime() - app.appliedDaysAgo * 86400000) : null;

    await prisma.application.upsert({
      where: { userId_jobId: { userId: user.id, jobId: jobRecords[app.jobIdx].id } },
      update: {},
      create: {
        userId: user.id,
        jobId: jobRecords[app.jobIdx].id,
        status: app.status,
        matchScore: app.matchScore,
        stateMachineState: app.state,
        appliedAt: applied,
      },
    });
  }
  console.log(`  ✅ ${appStatuses.length} applications seeded`);

  // 6. Q&A Bank
  const qaEntries = [
    { question: 'What is your full name?', answer: 'Demo User', category: 'PERSONAL', source: 'user' },
    { question: 'What is your email address?', answer: email, category: 'PERSONAL', source: 'user' },
    { question: 'What is your phone number?', answer: '+1-555-0100', category: 'PERSONAL', source: 'user' },
    { question: 'Are you authorized to work in India?', answer: 'Yes', category: 'LEGAL', source: 'user' },
    { question: 'What is your expected salary?', answer: '₹30–40 LPA', category: 'COMPENSATION', source: 'user' },
    { question: 'Are you willing to relocate?', answer: 'Yes, within India', category: 'AVAILABILITY', source: 'user' },
    { question: 'When can you start?', answer: 'Within 30 days of offer acceptance', category: 'AVAILABILITY', source: 'user' },
    { question: 'How many years of experience do you have?', answer: '3+ years in software development', category: 'EXPERIENCE', source: 'resume' },
    { question: 'What programming languages are you proficient in?', answer: 'TypeScript, JavaScript, Python, Java', category: 'TECHNICAL', source: 'resume' },
    { question: 'Why do you want to work at our company?', answer: 'I am excited about the opportunity to contribute to innovative products that impact millions of users while growing alongside a world-class engineering team.', category: 'BEHAVIORAL', source: 'ai' },
  ];

  // Stable ids derived from the user id + index so re-seeding is idempotent
  for (const [i, qa] of qaEntries.entries()) {
    const id = `seed-qa-${user.id}-${i}`;
    await prisma.qAEntry.upsert({
      where: { id },
      update: { question: qa.question, answer: qa.answer, category: qa.category, source: qa.source },
      create: {
        id,
        userId: user.id,
        question: qa.question,
        answer: qa.answer,
        category: qa.category,
        source: qa.source,
        usageCount: i + 1,
      },
    });
  }
  console.log(`  ✅ ${qaEntries.length} Q&A bank entries seeded`);

  // 7. Automation logs (recent activity)
  const logs = [
    { agent: 'orchestrator', action: 'apply', status: 'success', details: '{"company":"Stripe","role":"Backend Engineer"}', duration: 45000 },
    { agent: 'resume_tailor', action: 'tailor', status: 'success', details: '{"atsScore":88,"deviation":12}', duration: 8000 },
    { agent: 'qa_learner', action: 'answer_batch', status: 'success', details: '{"answered":5,"needsHuman":1}', duration: 3200 },
    { agent: 'job_matcher', action: 'match', status: 'success', details: '{"newMatches":3,"totalScanned":47}', duration: 5500 },
    { agent: 'orchestrator', action: 'apply', status: 'error', details: '{"company":"Amazon","error":"CAPTCHA detected"}', duration: 12000 },
  ];

  for (const [i, log] of logs.entries()) {
    const id = `seed-log-${user.id}-${i}`;
    await prisma.automationLog.upsert({
      where: { id },
      update: {},
      create: {
        id,
        userId: user.id,
        agent: log.agent,
        action: log.action,
        status: log.status,
        details: log.details,
        duration: log.duration,
      },
    });
  }
  console.log(`  ✅ ${logs.length} automation logs seeded`);

  console.log('\nSeed complete.\n');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
