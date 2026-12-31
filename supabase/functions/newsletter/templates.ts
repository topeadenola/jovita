// The email designs, as approved, with every sentence pulled out so HQ can edit it. %%NAMES%% are filled in by build.ts.
// Generated from the design script. The words below are the starting point; HQ sends its edited copy with each email.
export type Words = { h1: string; body: string; lead: string; items: string[][]; tag: string; h2: string; sub: string; steps: string[]; cta: string; end: string };
export type Design = { lang: string; subject: string; name: string; sign: string; role: string; foot: string; un: string; photo?: string[]; content: Words };
export const PARA = "<p style=\"margin:0 0 18px;font:400 17px/1.65 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#3A3A40\">%%</p>";
// A photo from that city's class, after the opening lines: [file, caption, what it shows]
export const PHOTO = "<img src=\"https://getjovita.com/email/%%F%%\" width=\"520\" alt=\"%%A%%\" style=\"display:block;border:0;width:100%;max-width:520px;height:auto;margin:6px 0 10px;font:400 15px/1.5 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#5C5C63\"><p style=\"margin:0 0 24px;font:400 14px/1.5 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#5C5C63\">%%C%%</p>";
export const LEAD = "<p style=\"margin:0 0 22px;font:400 17px/1.65 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#3A3A40\">%%LEAD%%</p>";
export const END = "<p style=\"margin:0 0 0;font:400 17px/1.65 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#3A3A40\">%%END%%</p>";
export const STEP = "<tr><td valign=\"top\" style=\"vertical-align:top;width:10px;padding:0 24px 12px 0;font:700 16px/1.55 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#261433\">%%N%%</td><td style=\"padding:0 0 12px;font:400 16px/1.55 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#261433\">%%T%%</td></tr>";
export const BUTTON = "<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin:10px 0 8px\"><tr><td bgcolor=\"#261433\" style=\"background:#261433\"><a href=\"%%U%%\" style=\"display:inline-block;padding:17px 30px;font:600 16px/1 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#FFFFFF;text-decoration:none\">%%T%%</a></td></tr></table>";
export const LIST = "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin:0 0 10px\">%%ITEMS%%</table>";
export const ITEMS = ["<tr><td valign=\"top\" style=\"vertical-align:top;width:20px;padding:22px 24px 22px 0;border-top:1px solid #E8E8EA\"><div aria-hidden=\"true\" style=\"width:20px;height:20px;margin-top:2px;line-height:0;font-size:0;background:#261433;border-radius:0 20px 0 0\">&nbsp;</div></td><td style=\"padding:22px 0;border-top:1px solid #E8E8EA;font:400 16px/1.6 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#5C5C63\"><strong style=\"font-weight:600;color:#16161A\">%%T%%</strong><br>%%D%%</td></tr>", "<tr><td valign=\"top\" style=\"vertical-align:top;width:20px;padding:22px 24px 22px 0;border-top:1px solid #E8E8EA\"><div aria-hidden=\"true\" style=\"width:20px;height:20px;margin-top:2px;line-height:0;font-size:0;background:#FFB320;border-radius:50%\">&nbsp;</div></td><td style=\"padding:22px 0;border-top:1px solid #E8E8EA;font:400 16px/1.6 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#5C5C63\"><strong style=\"font-weight:600;color:#16161A\">%%T%%</strong><br>%%D%%</td></tr>", "<tr><td valign=\"top\" style=\"vertical-align:top;width:20px;padding:22px 24px 22px 0;border-top:1px solid #E8E8EA\"><div aria-hidden=\"true\" style=\"width:20px;height:20px;margin-top:2px;line-height:0;font-size:0;background:#CDB6F0;border-radius:20px 20px 0 0\">&nbsp;</div></td><td style=\"padding:22px 0;border-top:1px solid #E8E8EA;font:400 16px/1.6 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#5C5C63\"><strong style=\"font-weight:600;color:#16161A\">%%T%%</strong><br>%%D%%</td></tr>"];
export const OFFER = "<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" bgcolor=\"#FFB320\" style=\"background:#FFB320;margin:14px 0 34px\"><tr><td class=\"adp\" style=\"padding:40px 40px 0\">\n<p style=\"margin:0 0 10px;font:600 15px/1.4 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#261433\">%%TAG%%</p>\n<h2 class=\"h2\" style=\"margin:0 0 14px;font:600 32px/1.15 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;letter-spacing:-.6px;color:#261433\">%%H2%%</h2>\n<p style=\"margin:0 0 24px;font:400 16px/1.6 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#3B2547\">%%SUB%%</p>\n<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\">%%STEPS%%</table>\n<table role=\"presentation\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"margin:16px 0 40px\"><tr><td bgcolor=\"#261433\" style=\"background:#261433\"><a href=\"https://app.getjovita.com/signup\" style=\"display:inline-block;padding:17px 30px;font:600 16px/1 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#FFFFFF;text-decoration:none\">%%CTA%%</a></td></tr></table>\n</td></tr><tr><td class=\"adp\" style=\"padding:0 34px\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" aria-hidden=\"true\"><tr><td width=\"25%\" align=\"center\" valign=\"bottom\" style=\"padding:0 6px\"><div style=\"width:38px;height:38px;margin:0 auto 7px;background:#261433;border-radius:50%;line-height:0;font-size:0\">&nbsp;</div><div style=\"height:52px;max-width:84px;margin:0 auto;background:#261433;border-radius:60px 60px 0 0;line-height:0;font-size:0\">&nbsp;</div></td><td width=\"25%\" align=\"center\" valign=\"bottom\" style=\"padding:0 6px\"><div style=\"width:38px;height:38px;margin:0 auto 7px;background:#FFD584;border-radius:50%;line-height:0;font-size:0\">&nbsp;</div><div style=\"height:52px;max-width:84px;margin:0 auto;background:#FFD584;border-radius:60px 60px 0 0;line-height:0;font-size:0\">&nbsp;</div></td><td width=\"25%\" align=\"center\" valign=\"bottom\" style=\"padding:0 6px\"><div style=\"width:38px;height:38px;margin:0 auto 7px;background:#FFD584;border-radius:50%;line-height:0;font-size:0\">&nbsp;</div><div style=\"height:52px;max-width:84px;margin:0 auto;background:#FFD584;border-radius:60px 60px 0 0;line-height:0;font-size:0\">&nbsp;</div></td><td width=\"25%\" align=\"center\" valign=\"bottom\" style=\"padding:0 6px\"><div style=\"width:38px;height:38px;margin:0 auto 7px;background:#FFD584;border-radius:50%;line-height:0;font-size:0\">&nbsp;</div><div style=\"height:52px;max-width:84px;margin:0 auto;background:#FFD584;border-radius:60px 60px 0 0;line-height:0;font-size:0\">&nbsp;</div></td></tr></table></td></tr></table>\n";
export const SHELL = "<!doctype html><html lang=\"%%LANG%%\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"color-scheme\" content=\"light only\"><title>%%TITLE%%</title>\n<link href=\"https://fonts.googleapis.com/css2?family=Figtree:wght@400;600;700&display=swap\" rel=\"stylesheet\">\n<style>@media (max-width:620px){.pad{padding-left:24px!important;padding-right:24px!important}.h1{font-size:34px!important}.adp{padding-left:24px!important;padding-right:24px!important}.h2{font-size:27px!important}}@media (max-width:480px){.sh .t{height:84px!important}.sh .l1{padding-top:21px!important}.sh .l2{width:42px!important;height:42px!important}}</style></head>\n<body style=\"margin:0;padding:0;background:#FFFFFF\">\n<table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" bgcolor=\"#FFFFFF\"><tr><td align=\"center\" style=\"padding:0 0 48px\"><table role=\"presentation\" width=\"100%\" cellpadding=\"0\" cellspacing=\"0\" border=\"0\" style=\"max-width:600px\">\n<tr><td style=\"padding:0\"><img src=\"https://getjovita.com/email/students-header.png\" width=\"600\" alt=\"Jovita\" style=\"display:block;border:0;width:100%;max-width:600px;height:auto\"></td></tr>\n<tr><td class=\"pad\" style=\"padding:28px 40px 0\">\n<h1 class=\"h1\" style=\"margin:0 0 26px;font:600 42px/1.12 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;letter-spacing:-1px;color:#16161A\">%%H1%%</h1>\n%%BODY%%%%LEADP%%\n%%LIST%%\n%%OFFER%%%%ENDP%%\n<p style=\"margin:34px 0 0;font:400 17px/1.6 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#3A3A40\">%%SIGN%%<br><strong style=\"font-weight:600;color:#16161A\">Tope Adenola</strong><br><span style=\"font-size:15px;color:#5C5C63\">%%ROLE%%</span></p></td></tr>\n<tr><td class=\"pad\" style=\"padding:44px 40px 0\"><p style=\"margin:0;padding-top:22px;border-top:1px solid #E8E8EA;font:400 13px/1.6 Figtree,'Segoe UI',Helvetica,Arial,sans-serif;color:#6B6B72\">%%FOOT%% <a href=\"%%UNSUB%%\" style=\"color:#6B6B72\">%%UN%%</a>.<br>Jovita by HorploadWorks Limited, Lagos, Nigeria</p></td></tr>\n</table></td></tr></table></body></html>";
export const STUDENTS: Record<string, Design> = {
 "lagos": {
  "lang": "en",
  "subject": "It’s been a while",
  "name": "there",
  "sign": "Talk soon,",
  "role": "Photographer and founder, Jovita",
  "foot": "You’re getting this because you signed up for my free photography class in Lagos in 2018. Not for you?",
  "un": "Unsubscribe",
  "content": {
   "h1": "It’s been a while.",
   "body": "Hi {first name},\n\nYou signed up for my free photography class in Lagos in 2018. I’m Tope, and I still think about those classes.\n\nWe talked about light, posing and cameras. We never got to the harder part: sending quotes, chasing payments, and delivering photos without losing anyone.\n\nSo I built something for it. It’s called Jovita, and it’s the tool I wish I had when I started.",
   "lead": "With Jovita you can:",
   "items": [
    [
     "Send a quote your client can say yes to",
     "They pick a package and accept. It becomes an invoice by itself."
    ],
    [
     "Get contracts signed before the shoot",
     "Your client signs from one link, on their phone."
    ],
    [
     "Deliver photos in a proper gallery",
     "Favourites, downloads, passwords and your own watermark."
    ]
   ],
   "tag": "For my past students",
   "h2": "Become a founding member for ₦10,000 a month.",
   "sub": "Pro is normally ₦15,000. The first 30 people keep ₦10,000 for as long as they stay.",
   "steps": [
    "Start free. No card needed.",
    "When you’re ready for Pro, enter the code **FOUNDING MEMBER**.",
    "Need a hand? Reply to this email and I’ll help you set up."
   ],
   "cta": "Start free",
   "end": "Are you still shooting? Reply and tell me what you’re working on. I’d love to know."
  }
 },
 "abuja": {
  "lang": "en",
  "subject": "It’s been a while",
  "name": "there",
  "sign": "Talk soon,",
  "role": "Photographer and founder, Jovita",
  "foot": "You’re getting this because you signed up for my free photography class in Abuja in June 2018. Not for you?",
  "un": "Unsubscribe",
  "photo": ["class-abuja.jpg", "Abuja, June 2018", "Students with their cameras at the Abuja class"],
  "content": {
   "h1": "It’s been a while.",
   "body": "Hi {first name},\n\nYou signed up for my free photography class in Abuja in June 2018. I’m Tope, and I still think about those classes.\n\nWe talked about light, posing and cameras. We never got to the harder part: sending quotes, chasing payments, and delivering photos without losing anyone.\n\nSo I built something for it. It’s called Jovita, and it’s the tool I wish I had when I started.",
   "lead": "With Jovita you can:",
   "items": [
    [
     "Send a quote your client can say yes to",
     "They pick a package and accept. It becomes an invoice by itself."
    ],
    [
     "Get contracts signed before the shoot",
     "Your client signs from one link, on their phone."
    ],
    [
     "Deliver photos in a proper gallery",
     "Favourites, downloads, passwords and your own watermark."
    ]
   ],
   "tag": "For my past students",
   "h2": "Become a founding member for ₦10,000 a month.",
   "sub": "Pro is normally ₦15,000. The first 30 people keep ₦10,000 for as long as they stay.",
   "steps": [
    "Start free. No card needed.",
    "When you’re ready for Pro, enter the code **FOUNDING MEMBER**.",
    "Need a hand? Reply to this email and I’ll help you set up."
   ],
   "cta": "Start free",
   "end": "Are you still shooting? Reply and tell me what you’re working on. I’d love to know."
  }
 },
 "abidjan": {
  "lang": "fr",
  "subject": "Ça fait longtemps",
  "name": "à vous",
  "sign": "À bientôt,",
  "role": "Photographe et fondateur de Jovita",
  "foot": "Vous recevez cet e-mail car vous vous étiez inscrit(e) à mon cours de photo gratuit à Abidjan en janvier 2019. Pas pour vous ?",
  "un": "Se désabonner",
  "photo": ["class-abidjan.jpg", "Abidjan, janvier 2019", "Photo de groupe du cours à Abidjan"],
  "content": {
   "h1": "Ça fait longtemps.",
   "body": "Bonjour {first name},\n\nVous vous étiez inscrit(e) à mon cours de photo gratuit à Abidjan, en janvier 2019. Je suis Tope, et je pense encore à ces cours.\n\nOn a parlé de lumière, de poses et d’appareils photo. On n’a jamais abordé le plus difficile : envoyer un devis, se faire payer et livrer les photos sans perdre personne.\n\nAlors j’ai créé un outil pour ça. Il s’appelle Jovita, et c’est celui que j’aurais voulu avoir à mes débuts. Il existe en français.",
   "lead": "Avec Jovita, vous pouvez :",
   "items": [
    [
     "Envoyer un devis facile à accepter",
     "Votre client choisit une formule et accepte. Le devis devient une facture tout seul."
    ],
    [
     "Faire signer vos contrats avant la séance",
     "Votre client signe avec un seul lien, sur son téléphone."
    ],
    [
     "Livrer vos photos dans une vraie galerie",
     "Favoris, téléchargements, mots de passe et votre propre filigrane."
    ]
   ],
   "tag": "Pour mes anciens élèves",
   "h2": "Devenez membre fondateur pour environ 4 500 F CFA par mois.",
   "sub": "Le forfait Pro coûte normalement environ 6 800 F CFA. Les 30 premiers gardent le tarif fondateur tant qu’ils restent. Vous payez chaque mois par mobile money, depuis votre téléphone. Les prix suivent le taux du jour.",
   "steps": [
    "Commencez gratuitement, sans carte.",
    "Quand vous serez prêt(e) pour Pro, entrez le code **FOUNDING MEMBER**.",
    "Besoin d’aide ? Répondez à cet e-mail et je vous aide à démarrer."
   ],
   "cta": "Commencer gratuitement",
   "end": "Vous faites toujours de la photo ? Répondez-moi et dites-moi sur quoi vous travaillez."
  }
 },
 "ghana": {
  "lang": "en",
  "subject": "It’s been a while",
  "name": "there",
  "sign": "Talk soon,",
  "role": "Photographer and founder, Jovita",
  "foot": "You’re getting this because you signed up for my free photography class in Ghana in August 2018. Not for you?",
  "un": "Unsubscribe",
  "photo": ["class-ghana.jpg", "Ghana, August 2018", "Group photo from the class in Ghana"],
  "content": {
   "h1": "It’s been a while.",
   "body": "Hi {first name},\n\nYou signed up for my free photography class in Ghana in August 2018. I’m Tope, and I still think about those classes.\n\nWe talked about light, posing and cameras. We never got to the harder part: sending quotes, chasing payments, and delivering photos without losing anyone.\n\nSo I built something for it. It’s called Jovita, and it’s the tool I wish I had when I started.",
   "lead": "With Jovita you can:",
   "items": [
    [
     "Send a quote your client can say yes to",
     "They pick a package and accept. It becomes an invoice by itself."
    ],
    [
     "Get contracts signed before the shoot",
     "Your client signs from one link, on their phone."
    ],
    [
     "Deliver photos in a proper gallery",
     "Favourites, downloads, passwords and your own watermark."
    ]
   ],
   "tag": "For my past students",
   "h2": "Become a founding member for about GH₵86 a month.",
   "sub": "Pro is normally about GH₵129. The first 30 people keep the founding price for as long as they stay. You pay each month by mobile money, from your phone. Prices use the day’s rate.",
   "steps": [
    "Start free. No card needed.",
    "When you’re ready for Pro, enter the code **FOUNDING MEMBER**.",
    "Need a hand? Reply to this email and I’ll help you set up."
   ],
   "cta": "Start free",
   "end": "Are you still shooting? Reply and tell me what you’re working on. I’d love to know."
  }
 },
 "tanzania": {
  "lang": "en",
  "subject": "It’s been a while",
  "name": "there",
  "sign": "Talk soon,",
  "role": "Photographer and founder, Jovita",
  "foot": "You’re getting this because you signed up for my free photography class in Tanzania in October 2018. Not for you?",
  "un": "Unsubscribe",
  "photo": ["class-tanzania.jpg", "Tanzania, October 2018", "Group photo from the class in Tanzania"],
  "content": {
   "h1": "It’s been a while.",
   "body": "Hi {first name},\n\nYou signed up for my free photography class in Tanzania in October 2018. I’m Tope, and I still think about those classes.\n\nWe talked about light, posing and cameras. We never got to the harder part: sending quotes, chasing payments, and delivering photos without losing anyone.\n\nSo I built something for it. It’s called Jovita, and it’s the tool I wish I had when I started.",
   "lead": "With Jovita you can:",
   "items": [
    [
     "Send a quote your client can say yes to",
     "They pick a package and accept. It becomes an invoice by itself."
    ],
    [
     "Get contracts signed before the shoot",
     "Your client signs from one link, on their phone."
    ],
    [
     "Deliver photos in a proper gallery",
     "Favourites, downloads, passwords and your own watermark."
    ]
   ],
   "tag": "For my past students",
   "h2": "Become a founding member for about TSh 20,500 a month.",
   "sub": "Pro is normally about TSh 30,500. The first 30 people keep the founding price for as long as they stay. You pay each month by mobile money, from your phone. Prices use the day’s rate.",
   "steps": [
    "Start free. No card needed.",
    "When you’re ready for Pro, enter the code **FOUNDING MEMBER**.",
    "Need a hand? Reply to this email and I’ll help you set up."
   ],
   "cta": "Start free",
   "end": "Are you still shooting? Reply and tell me what you’re working on. I’d love to know."
  }
 }
};
