-- What the user agreed to about job-site sign-ins and new accounts. No passwords or usernames.
CREATE TABLE "site_account_settings" (
    "userId" TEXT NOT NULL,
    "signInAt" TIMESTAMP(3),
    "createAt" TIMESTAMP(3),
    "realLoginsAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "site_account_settings_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "site_account_settings" ADD CONSTRAINT "site_account_settings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
