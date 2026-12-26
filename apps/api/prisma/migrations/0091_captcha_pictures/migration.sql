-- CAPTCHA messages sent before pictures existed held only a link. They are sent again with a "Try again" button.
UPDATE "telegram_messages" SET "state" = 'resend' WHERE "kind" = 'captcha' AND "state" = 'waiting';
