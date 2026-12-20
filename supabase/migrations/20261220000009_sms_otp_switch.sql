-- Owner switches SMS OTP login on once the SMS provider (MSG91 + DLT) is ready.
alter table public.shop_settings add column if not exists sms_otp_enabled boolean not null default false;
