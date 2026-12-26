-- These checks were reported as impossible to show, because the app looked in the wrong frame. They are offered again.
UPDATE "inbox_items" SET "payload" = "payload" - 'why' WHERE "kind" = 'captcha' AND "status" = 'open' AND "payload"->>'why' = 'no_picture';
UPDATE "telegram_messages" SET "state" = 'resend' WHERE "kind" = 'captcha' AND "state" = 'waiting';
