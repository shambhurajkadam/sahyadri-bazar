-- =====================================================================
-- SAHYADRI BAZAR — Migration 6: reference data the app needs to run.
-- Villages and charges are SAMPLE values — the owner edits them in the
-- admin dashboard.
-- =====================================================================

insert into public.shop_settings (id, min_order_amount, payment_window_minutes, allow_scheduled_orders)
values (1, 199, 15, false)
on conflict (id) do nothing;

-- 0 = Sunday … 6 = Saturday
insert into public.shop_timings (day_of_week, is_open, opens_at, closes_at) values
  (0, true, '08:00', '13:00'),
  (1, true, '07:00', '21:00'),
  (2, true, '07:00', '21:00'),
  (3, true, '07:00', '21:00'),
  (4, true, '07:00', '21:00'),
  (5, true, '07:00', '21:00'),
  (6, true, '07:00', '21:00')
on conflict (day_of_week) do nothing;

insert into public.categories (slug, name_en, name_mr, name_hi, icon, sort_order) values
  ('rice-grains',        'Rice & Grains',        'तांदूळ व धान्य',        'चावल और अनाज',        'rice',      1),
  ('wheat-flour',        'Wheat & Flour',        'गहू व पीठ',             'गेहूं और आटा',          'wheat',     2),
  ('pulses-dal',         'Pulses & Dal',         'कडधान्ये व डाळी',       'दालें',                'beans',     3),
  ('cooking-oil',        'Cooking Oil',          'खाद्यतेल',              'खाद्य तेल',             'oil',       4),
  ('ghee-butter',        'Ghee & Butter',        'तूप व लोणी',            'घी और मक्खन',          'butter',    5),
  ('spices-masala',      'Spices & Masala',      'मसाले',                 'मसाले',                'pepper',    6),
  ('sugar-jaggery',      'Sugar & Jaggery',      'साखर व गूळ',            'चीनी और गुड़',          'sugar',     7),
  ('biscuits-snacks',    'Biscuits & Snacks',    'बिस्किटे व नमकीन',      'बिस्कुट और नमकीन',     'cookie',    8),
  ('dairy',              'Dairy Products',       'दुग्धजन्य पदार्थ',       'डेयरी उत्पाद',          'milk',      9),
  ('beverages',          'Beverages',            'पेये',                  'पेय पदार्थ',            'cup',      10),
  ('vegetables',         'Vegetables',           'भाजीपाला',              'सब्ज़ियाँ',              'carrot',   11),
  ('fruits',             'Fruits',               'फळे',                   'फल',                   'apple',    12),
  ('household-cleaning', 'Household Cleaning',   'घरगुती स्वच्छता',        'घरेलू सफ़ाई',            'spray',    13),
  ('personal-care',      'Personal Care',        'वैयक्तिक काळजी',         'व्यक्तिगत देखभाल',       'soap',     14),
  ('other-grocery',      'Other Grocery',        'इतर किराणा',            'अन्य किराना',           'basket',   15)
on conflict (slug) do nothing;

with v as (
  insert into public.villages (name_en, name_mr, name_hi, est_delivery_minutes, sort_order) values
    ('Girvi',    'गिरवी',   'गिरवी',   45, 1),
    ('Phaltan',  'फलटण',   'फलटण',   60, 2),
    ('Lonand',   'लोणंद',   'लोणंद',   90, 3),
    ('Baramati', 'बारामती', 'बारामती', 120, 4)
  returning id, name_en
)
insert into public.delivery_charges (village_id, charge, free_delivery_above)
select v.id,
       case v.name_en when 'Girvi' then 20 when 'Phaltan' then 30 when 'Lonand' then 40 when 'Baramati' then 50 end,
       999
  from v;
