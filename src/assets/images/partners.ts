import type { Partner, ShadowingDrill } from "../types.ts";

export const STUDIO_HERO_IMAGE = "/src/assets/images/studio_hero_1797769972882.jpg";

export const PARTNERS: Partner[] = [
  {
    id: "rahul",
    name: "Rahul Sharma",
    role: "Engineering Hiring Manager",
    location: "Bengaluru",
    accent: "Indian Neutral",
    voiceName: "Puck",
    image: "/src/assets/images/partner_rohan_1797770774330.jpg",
    bio: "Clear, approachable Bengaluru tech lead. Great for job interviews, campus placements, standups, and fixing office grammar traps.",
    pace: "Natural · 140 wpm",
    scenarios: [
      {
        id: "rahul-interview",
        title: "IT & Placement HR Interview",
        brief:
          "Practice introducing yourself without 'myself', explaining projects in crisp past tense, and answering 'Tell me about yourself' confidently.",
        level: "Upper-Int (B2)",
        focusTag: "Intro & past tense",
        openingLine:
          "Hey, thanks for joining! Let's keep this relaxed—could you introduce yourself and tell me about one project you worked on recently?",
        suggestedPrompts: [
          "Start with 'Hi, I'm [name]' instead of 'Myself [name]'.",
          "Explain one challenge you solved using past simple.",
        ],
      },
      {
        id: "rahul-client",
        title: "Daily Standup & Client Call",
        brief:
          "Update your manager cleanly on completed work, blockers, and timelines without 'revert back' or 'from two days'.",
        level: "Intermediate (B1–B2)",
        focusTag: "Office English & tenses",
        openingLine:
          "Morning! Quick sync before the client joins—what did you wrap up yesterday, and is anything blocked right now?",
        suggestedPrompts: [
          "Say how long you've been working on a task using 'for' or 'since'.",
          "Ask to move a meeting earlier using 'move up' instead of 'prepone'.",
        ],
      },
    ],
  },
  {
    id: "ananya",
    name: "Ananya Deshmukh",
    role: "Communications Host",
    location: "Mumbai",
    accent: "Urban Indian",
    voiceName: "Aoede",
    image: "/src/assets/images/partner_ananya_1797770774331.jpg",
    bio: "Warm, effortless Mumbai cadence with Hinglish support when you get stuck. Built for daily chai-time fluency and multi-hour comfort.",
    pace: "Unrushed · 135 wpm",
    scenarios: [
      {
        id: "ananya-daily",
        title: "Everyday Chai Break Chat",
        brief:
          "Talk freely about your routine, weekend plans, movies, cricket, family functions, or food—ideal for relaxed 1 to 5 hour daily practice.",
        level: "Intermediate (B1–B2)",
        focusTag: "Daily fluency & articles",
        openingLine:
          "Hey! Finally got a quick chai break—how's your day going so far? Anything fun lined up for the weekend?",
        suggestedPrompts: [
          "Talk about your last weekend or a family function you attended.",
          "If stuck on a phrase, try saying it in Hinglish—she'll give you the English!",
        ],
      },
      {
        id: "ananya-life",
        title: "Landlord, Bank & City Errands",
        brief:
          "Handle real Indian daily situations—negotiating rent, calling customer support, or asking for help politely without sounding stiff.",
        level: "Intermediate (B1–B2)",
        focusTag: "Polite questions & prepositions",
        openingLine:
          "Hi, I got your message about the apartment maintenance issue—what exactly has been happening since yesterday?",
        suggestedPrompts: [
          "Explain a problem that started two days ago using 'since' or 'for'.",
          "Ask politely when the technician will arrive.",
        ],
      },
    ],
  },
  {
    id: "maya",
    name: "Maya Patel",
    role: "Global Clinical Advisor",
    location: "Toronto",
    accent: "Global English",
    voiceName: "Kore",
    image: "/src/assets/images/partner_maya_1797769971860.jpg",
    bio: "Neutral international diction ideal if you're preparing for IELTS speaking, moving abroad, or handling overseas healthcare and work calls.",
    pace: "Measured · 130 wpm",
    scenarios: [
      {
        id: "maya-ielts",
        title: "IELTS-Style Open Discussion",
        brief:
          "Build structured, grammatically accurate answers on cities, education, habits, and career goals with gentle follow-up probing.",
        level: "Advanced (C1)",
        focusTag: "Complex clauses & flow",
        openingLine:
          "Let's ease into a real topic—do you think growing up in a smaller Indian town or a metro city shapes a person differently?",
        suggestedPrompts: [
          "Give one personal example in past tense and one comparison.",
          "Use connectors like 'On the other hand' or 'Honestly, I feel…'",
        ],
      },
      {
        id: "maya-clinic",
        title: "Doctor Visit & Explaining Habits",
        brief:
          "Describe sleep, energy, or health issues clearly using duration grammar ('I've had this for three days').",
        level: "Intermediate (B1–B2)",
        focusTag: "For vs. since",
        openingLine:
          "Welcome in—thanks for making time. Tell me how you've been feeling and how long this has been bothering you.",
        suggestedPrompts: [
          "Avoid 'I am having headache from Monday'—use 'I've had a headache since Monday'.",
        ],
      },
    ],
  },
  {
    id: "oliver",
    name: "Oliver Bennett",
    role: "UK Client Lead",
    location: "London",
    accent: "British RP",
    voiceName: "Charon",
    image: "/src/assets/images/partner_oliver_1797769971171.jpg",
    bio: "Practice understanding and replying smoothly to British clients, remote UK managers, and global colleagues without losing confidence.",
    pace: "Unrushed · 135 wpm",
    scenarios: [
      {
        id: "oliver-stakeholder",
        title: "UK Stakeholder Sync",
        brief:
          "Discuss deliverables, disagree politely, and confirm next steps in crisp global English that lands smoothly across time zones.",
        level: "Advanced (C1)",
        focusTag: "Polite pushback & /v/ vs /w/",
        openingLine:
          "Alright, thanks for jumping on late your time! How are we tracking on Friday's handover—any risks I should know about?",
        suggestedPrompts: [
          "Push back politely on a tight timeline without saying 'not possible'.",
          "Summarize action items clearly at the end.",
        ],
      },
      {
        id: "oliver-travel",
        title: "Global Team Offsite Small Talk",
        brief:
          "Build ease with unscripted small talk over coffee—food, travel, weather, and working across India and the UK.",
        level: "Upper-Int (B2)",
        focusTag: "Conditionals & linking",
        openingLine:
          "So if I finally made it over to your city next winter, what are the two places you'd definitely take me?",
        suggestedPrompts: [
          "Use 'If you visit, I would definitely take you to…'",
        ],
      },
    ],
  },
];

export const SHADOWING_DRILLS: ShadowingDrill[] = [
  {
    id: "in-for-since",
    type: "grammar",
    focus: "For / Since (not 'from')",
    category: "Prepositions",
    sentence: "I've been working on this feature for two days, since Monday morning.",
    wrongExample: "I am working on this feature from two days.",
    ipaOrRule: "Duration → for + have been · Start point → since + have been",
    tip: "With ongoing actions from the past to now, switch 'am working from' to 'have been working for/since'.",
    hinglishTip: "Agar kaam past se ab tak chal raha hai, toh 'from two days' nahi — 'have been ... for two days' ya 'since Monday' bolo.",
    accent: "Indian Neutral",
    voiceName: "Puck",
  },
  {
    id: "in-stative-ing",
    type: "grammar",
    focus: "Have / Know (not 'having/knowing')",
    category: "Tense",
    sentence: "I have a quick question about the schedule, and I know how to fix it.",
    wrongExample: "I am having one doubt and I am knowing the solution.",
    ipaOrRule: "State verbs (have, know, want, understand) → Simple Present",
    tip: "Avoid adding '-ing' to state verbs like have, know, believe, and prefer.",
    hinglishTip: "'I am having a doubt' aur 'I am knowing' mat bolo — seedha 'I have a question' aur 'I know' use karo.",
    accent: "Indian Neutral",
    voiceName: "Aoede",
  },
  {
    id: "in-office-clean",
    type: "grammar",
    focus: "Global Office Phrasing",
    category: "Prepositions",
    sentence: "Let's discuss the budget tomorrow, and I'll get back to you before five.",
    wrongExample: "Let's discuss about the budget tomorrow and revert back.",
    ipaOrRule: "discuss (no 'about') · reply / get back (no 'revert back')",
    tip: "Drop redundant extras: 'discuss' already means talk about, and 'return' already means go back.",
    hinglishTip: "'Discuss about' mein 'about' extra hai aur 'revert back' mein 'back' extra hai — simple 'discuss' aur 'get back to you' bolo.",
    accent: "British RP",
    voiceName: "Charon",
  },
  {
    id: "in-did-base",
    type: "grammar",
    focus: "Did + Base Verb",
    category: "Tense",
    sentence: "I didn't know about the update—did you go to the morning call?",
    wrongExample: "I didn't knew about the update—did you went?",
    ipaOrRule: "did / didn't + base verb (know, go, tell, see)",
    tip: "Once 'did' carries the past tense, the main verb goes right back to its simple base form.",
    hinglishTip: "Jab 'did' ya 'didn't' lag jaaye, toh main verb ko base form mein rakho: 'didn't know', 'did you go' — double past mat lagao.",
    accent: "Indian Neutral",
    voiceName: "Puck",
  },
  {
    id: "in-myself-intro",
    type: "grammar",
    focus: "Confident Self-Introduction",
    category: "Pronouns",
    sentence: "Hi, I'm Rahul, and I moved to Bengaluru from Pune three years ago.",
    wrongExample: "Myself Rahul, I am belonging to Pune.",
    ipaOrRule: "Use 'I'm [name]' or 'My name is [name]' · 'I'm from'",
    tip: "Keep introductions crisp and direct—great for HR interviews and US/UK client calls.",
    hinglishTip: "Interview mein 'Myself...' ki jagah 'Hi, I'm...' ya 'My name is...' bolo — zyada confident aur professional lagta hai.",
    accent: "Indian Neutral",
    voiceName: "Puck",
  },
  {
    id: "in-articles",
    type: "grammar",
    focus: "Articles (a / an / the)",
    category: "Articles",
    sentence: "I took an early metro to the office and bought a cup of chai.",
    wrongExample: "I took early metro to office and bought cup of chai.",
    ipaOrRule: "a + consonant · an + vowel sound · the + specific place/item",
    tip: "Keep 'a', 'an', and 'the' soft and quick—don't drop them completely.",
    hinglishTip: "'Early metro' se pehle 'an' aur specific 'office' se pehle 'the' lightly jodo — bilkul drop mat karo.",
    accent: "Indian Neutral",
    voiceName: "Aoede",
  },
  {
    id: "pron-v-w",
    type: "pronunciation",
    focus: "Clear /v/ vs. /w/",
    category: "Consonants",
    sentence: "We had a very warm welcome while visiting the west village.",
    ipaOrRule: "/wiː · ˈvɛri · wɔːrm · ˈwɛlkəm · waɪl · ˈvɪzɪtɪŋ · wɛst · ˈvɪlɪdʒ/",
    tip: "For /v/, gently touch top teeth to lower lip and vibrate. For /w/, round both lips like blowing a whistle.",
    hinglishTip: "/v/ ke liye upar wale teeth ko lower lip par touch karo (very, visit). /w/ ke liye lips ko round karo jaise 'oo' bolte ho (we, warm).",
    accent: "British RP",
    voiceName: "Charon",
  },
  {
    id: "pron-th-fricative",
    type: "pronunciation",
    focus: "Crisp /θ/ and /ð/",
    category: "Consonants",
    sentence: "I think that both of these methods are worth trying through the week.",
    ipaOrRule: "/θɪŋk · ðæt · boʊθ · ðiːz · ˈmɛθədz · wɜːrθ/",
    tip: "Let air slide steadily with your tongue lightly between your teeth instead of stopping it hard like 'th' in Hindi.",
    hinglishTip: "Hindi wale hard 'th/dh' ki jagah tongue tip ko teeth ke beech halka rakh kar air pass hone do — 'think', 'three', 'both'.",
    accent: "Indian Neutral",
    voiceName: "Kore",
  },
  {
    id: "pron-word-stress",
    type: "pronunciation",
    focus: "Global Word Stress",
    category: "Stress",
    sentence: "That's an INteresting point about caREER growth and soft deVELopment.",
    ipaOrRule: "IN-ter-est-ing · ca-REER · de-VEL-op-ment · COM-fort-a-ble",
    tip: "Push energy onto the stressed syllable and let surrounding vowels relax slightly.",
    hinglishTip: "Har syllable ko equal force mat do — stressed part thoda clearly highlight karo: de-VEL-op-ment, ca-REER, COM-fort-able.",
    accent: "British RP",
    voiceName: "Charon",
  },
];

export const HINGLISH_QUICK_EXAMPLES = [
  "Mujhe kal leave chahiye kyunki ghar pe function hai.",
  "Mera laptop do din se hang ho raha hai.",
  "Aap please ye point ek baar phir explain kar sakte ho?",
  "Main is project pe pichle 6 mahine se kaam kar raha hoon.",
];
