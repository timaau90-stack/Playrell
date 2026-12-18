// ONE JOBS — ma’lumotnomalar: hududlar (14 ta viloyat/shahar va tumanlar), kasb kategoriyalari, jadval/tajriba turlari.
// Bitta manba: server shu ro‘yxat bo‘yicha tekshiradi, frontend esa /jobs/api/boot orqali oladi.

export const REGIONS = [
  ['tsh', 'Toshkent shahri', ['Bektemir', 'Chilonzor', 'Mirobod', 'Mirzo Ulug‘bek', 'Olmazor', 'Sergeli', 'Shayxontohur', 'Uchtepa', 'Yakkasaroy', 'Yangihayot', 'Yashnobod', 'Yunusobod']],
  ['tsv', 'Toshkent viloyati', ['Nurafshon sh.', 'Angren sh.', 'Bekobod sh.', 'Chirchiq sh.', 'Olmaliq sh.', 'Ohangaron sh.', 'Yangiyo‘l sh.', 'Bekobod tumani', 'Bo‘ka', 'Bo‘stonliq', 'Chinoz', 'Qibray', 'Ohangaron tumani', 'Oqqo‘rg‘on', 'Parkent', 'Piskent', 'Quyichirchiq', 'O‘rtachirchiq', 'Yuqorichirchiq', 'Yangiyo‘l tumani', 'Zangiota', 'Toshkent tumani']],
  ['sam', 'Samarqand', ['Samarqand sh.', 'Kattaqo‘rg‘on sh.', 'Bulung‘ur', 'Ishtixon', 'Jomboy', 'Kattaqo‘rg‘on tumani', 'Qo‘shrabot', 'Narpay', 'Nurobod', 'Oqdaryo', 'Paxtachi', 'Payariq', 'Pastdarg‘om', 'Samarqand tumani', 'Toyloq', 'Urgut']],
  ['bux', 'Buxoro', ['Buxoro sh.', 'Kogon sh.', 'Buxoro tumani', 'G‘ijduvon', 'Jondor', 'Kogon tumani', 'Olot', 'Peshku', 'Qorako‘l', 'Qorovulbozor', 'Romitan', 'Shofirkon', 'Vobkent']],
  ['and', 'Andijon', ['Andijon sh.', 'Xonobod sh.', 'Andijon tumani', 'Asaka', 'Baliqchi', 'Bo‘ston', 'Buloqboshi', 'Izboskan', 'Jalaquduq', 'Marhamat', 'Oltinko‘l', 'Paxtaobod', 'Qo‘rg‘ontepa', 'Shahrixon', 'Ulug‘nor', 'Xo‘jaobod']],
  ['far', 'Farg‘ona', ['Farg‘ona sh.', 'Qo‘qon sh.', 'Marg‘ilon sh.', 'Quvasoy sh.', 'Beshariq', 'Bag‘dod', 'Buvayda', 'Dang‘ara', 'Farg‘ona tumani', 'Furqat', 'Qo‘shtepa', 'Quva', 'Rishton', 'So‘x', 'Toshloq', 'Uchko‘prik', 'O‘zbekiston tumani', 'Oltiariq', 'Yozyovon']],
  ['nam', 'Namangan', ['Namangan sh.', 'Davlatobod', 'Chortoq', 'Chust', 'Kosonsoy', 'Mingbuloq', 'Namangan tumani', 'Norin', 'Pop', 'To‘raqo‘rg‘on', 'Uchqo‘rg‘on', 'Uychi', 'Yangiqo‘rg‘on']],
  ['qas', 'Qashqadaryo', ['Qarshi sh.', 'Shahrisabz sh.', 'Chiroqchi', 'Dehqonobod', 'G‘uzor', 'Kasbi', 'Kitob', 'Koson', 'Ko‘kdala', 'Mirishkor', 'Muborak', 'Nishon', 'Qamashi', 'Qarshi tumani', 'Shahrisabz tumani', 'Yakkabog‘']],
  ['sur', 'Surxondaryo', ['Termiz sh.', 'Angor', 'Bandixon', 'Boysun', 'Denov', 'Jarqo‘rg‘on', 'Muzrabot', 'Oltinsoy', 'Qiziriq', 'Qumqo‘rg‘on', 'Sariosiyo', 'Sherobod', 'Sho‘rchi', 'Termiz tumani', 'Uzun']],
  ['jiz', 'Jizzax', ['Jizzax sh.', 'Arnasoy', 'Baxmal', 'Do‘stlik', 'Forish', 'G‘allaorol', 'Mirzacho‘l', 'Paxtakor', 'Sharof Rashidov', 'Yangiobod', 'Zafarobod', 'Zarbdor', 'Zomin']],
  ['sir', 'Sirdaryo', ['Guliston sh.', 'Yangiyer sh.', 'Shirin sh.', 'Boyovut', 'Guliston tumani', 'Mirzaobod', 'Oqoltin', 'Sardoba', 'Sayxunobod', 'Sirdaryo tumani', 'Xovos']],
  ['nav', 'Navoiy', ['Navoiy sh.', 'Zarafshon sh.', 'G‘ozg‘on sh.', 'Karmana', 'Konimex', 'Navbahor', 'Nurota', 'Qiziltepa', 'Tomdi', 'Uchquduq', 'Xatirchi']],
  ['xor', 'Xorazm', ['Urganch sh.', 'Xiva sh.', 'Bog‘ot', 'Gurlan', 'Hazorasp', 'Xonqa', 'Qo‘shko‘pir', 'Shovot', 'Urganch tumani', 'Xiva tumani', 'Yangiariq', 'Yangibozor', 'Tuproqqal’a']],
  ['qqr', 'Qoraqalpog‘iston', ['Nukus sh.', 'Amudaryo', 'Beruniy', 'Bo‘zatov', 'Chimboy', 'Ellikqal’a', 'Kegeyli', 'Mo‘ynoq', 'Nukus tumani', 'Qanliko‘l', 'Qo‘ng‘irot', 'Qorao‘zak', 'Shumanay', 'Taxiatosh', 'Taxtako‘pir', 'To‘rtko‘l', 'Xo‘jayli']]
];

export const CATEGORIES = [
  ['it', 'IT va dasturlash', '💻'],
  ['design', 'Dizayn', '🎨'],
  ['marketing', 'Marketing va SMM', '📣'],
  ['sales', 'Savdo va sotuv', '🛍️'],
  ['build', 'Qurilish', '🏗️'],
  ['driver', 'Haydovchilik', '🚗'],
  ['delivery', 'Yetkazib berish', '📦'],
  ['food', 'Oshpazlik va restoran', '🍳'],
  ['hotel', 'Mehmonxona va turizm', '🏨'],
  ['medical', 'Tibbiyot', '🩺'],
  ['edu', 'Ta’lim', '📚'],
  ['finance', 'Moliya va buxgalteriya', '📊'],
  ['factory', 'Ishlab chiqarish', '🏭'],
  ['cleaning', 'Tozalash xizmatlari', '🧽'],
  ['master', 'Usta va texnik xizmatlar', '🔧'],
  ['office', 'Ofis ishlari', '🗂️'],
  ['law', 'Huquq', '⚖️'],
  ['other', 'Boshqa kasblar', '✨']
];

export const SCHEDULES = [
  ['full', 'To‘liq stavka'],
  ['part', 'Yarim stavka'],
  ['shift', 'Smenali ish'],
  ['daily', 'Kunlik ish'],
  ['flex', 'Erkin jadval']
];
export const WORK = [
  ['office', 'Ofisda'],
  ['remote', 'Masofaviy'],
  ['hybrid', 'Aralash']
];
export const EXPERIENCE = [
  ['none', 'Tajribasiz'],
  ['1', '1–3 yil'],
  ['3', '3–6 yil'],
  ['6', '6 yildan ortiq']
];
export const START = [
  ['now', 'Darhol'],
  ['week', '1 hafta ichida'],
  ['month', '1 oy ichida']
];
export const APP_STATUS = [
  ['new', 'Yangi ariza'],
  ['review', 'Ko‘rib chiqilmoqda'],
  ['interview', 'Suhbatga taklif qilindi'],
  ['accepted', 'Qabul qilindi'],
  ['rejected', 'Rad etildi']
];
// Pullik xizmatlar. Narxlar shu yerda (admin panel yo‘q). To‘lov tizimi ulanmaguncha faqat TEST rejimi:
// pul yechilmaydi, xizmat yoqilmaydi, payments jadvaliga status='test' bilan yoziladi.
export const PRODUCTS = [
  ['vip', 'VIP vakansiya', 'Qidiruvda 7 kun eng yuqorida, VIP belgisi bilan', 49000, 7],
  ['boost', 'Yuqoriga ko‘tarish', 'Vakansiya yangi e’lonlar ichida yana birinchi o‘ringa chiqadi', 15000, 0],
  ['company', 'Kompaniya Premium', '30 tagacha faol vakansiya, logotip ajratib ko‘rsatiladi', 199000, 30],
  ['search', 'Kengaytirilgan nomzod qidiruvi', 'Kuniga 100 tagacha taklif, saqlangan nomzodlar cheklovsiz', 99000, 30],
  ['slots', '+5 vakansiya joyi', 'Bepul 5 ta faol vakansiyaga qo‘shimcha 5 ta (30 kun)', 29000, 30],
  ['ads', 'Reklama', 'ONE JOBS bosh sahifasida banner (kelishuv asosida)', 0, 0]
];
