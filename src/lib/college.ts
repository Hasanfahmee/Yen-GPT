// Shared (client and server safe) definitions for the college module.
//
// Yen GPT answers from published college material. It does not connect to a
// college ERP, so anything that needs a live record (a balance, an attendance
// figure, a result, an application decision) is listed in `officeOnly` and is
// pointed back to the college office instead of being guessed.

export type CollegeTopic = {
  slug: string;
  label: string;
  summary: string;
  /** What the module covers, taken from the project module list. */
  covers: string[];
  /** What this topic deliberately leaves to the college office. */
  officeOnly: string[];
  examples: string[];
};

export const COLLEGE_TOPICS: CollegeTopic[] = [
  {
    slug: "info",
    label: "College information",
    summary: "Who the college is, where it is, and when it is open.",
    covers: [
      "College name and details",
      "Contact numbers and address",
      "Departments and courses",
      "Academic calendar and working days",
      "College and office timings",
    ],
    officeOnly: [],
    examples: [
      "What are the college timings?",
      "Which departments does the college have?",
    ],
  },
  {
    slug: "fees",
    label: "Fees & payments",
    summary: "Published fee structures, due dates, late fees and refund rules.",
    covers: [
      "Tuition, semester and examination fees",
      "Fee due dates and late fees",
      "Refund information",
      "Scholarship and fee concessions",
    ],
    officeOnly: [
      "Your live balance",
      "Making payments",
      "Receipts and payment history",
    ],
    examples: [
      "How much is the third semester fee?",
      "What is the late fee after the due date?",
    ],
  },
  {
    slug: "fines",
    label: "Fines & penalties",
    summary: "What fines exist, how much they are, and why they are charged.",
    covers: [
      "Library, ID-card and late-payment fines",
      "Attendance penalties",
      "Disciplinary fines",
    ],
    officeOnly: ["Whether you currently owe a fine", "Paying a fine"],
    examples: [
      "What is the fine for losing an ID card?",
      "What is the fine for a late library return?",
    ],
  },
  {
    slug: "accounts",
    label: "Student account",
    summary: "What a student record contains and how to get it corrected.",
    covers: [
      "Profile, register number, course and batch",
      "Guardian details",
      "How to correct personal details",
    ],
    officeOnly: ["Viewing or editing your own record"],
    examples: ["How do I correct my name on college records?"],
  },
  {
    slug: "id-card",
    label: "ID card",
    summary: "ID-card rules, validity, and the lost or duplicate ID procedure.",
    covers: [
      "ID-card validity and rules",
      "Lost ID procedure",
      "Duplicate ID application",
    ],
    officeOnly: ["Issuing or printing an ID card"],
    examples: [
      "I lost my ID card. What do I do?",
      "How long is an ID card valid?",
    ],
  },
  {
    slug: "academics",
    label: "Academic information",
    summary: "Subjects, syllabus, credits, course structure and assessment.",
    covers: [
      "Subjects, syllabus and credits",
      "Course structure",
      "Internal assessment and assignments",
      "Academic resources",
    ],
    officeOnly: ["Your own internal marks"],
    examples: [
      "How are internal assessment marks calculated?",
      "How many credits is the course?",
    ],
  },
  {
    slug: "question-papers",
    label: "Previous question papers",
    summary: "Previous-year papers and model papers, by subject and semester.",
    covers: [
      "Subject, semester and year-wise papers",
      "Model papers and question banks",
    ],
    officeOnly: [],
    examples: ["Where can I find previous year question papers?"],
  },
  {
    slug: "exams",
    label: "Exams",
    summary:
      "Exam rules, timetables, hall tickets, revaluation and supplementary exams.",
    covers: [
      "Exam timetable, fees and rules",
      "Hall ticket and exam centre",
      "Revaluation and supplementary exams",
    ],
    officeOnly: ["Exam registration", "Results", "Your marks"],
    examples: [
      "How do I apply for revaluation?",
      "What items are allowed in the exam hall?",
    ],
  },
  {
    slug: "attendance",
    label: "Attendance",
    summary: "Attendance rules, shortage, leave and condonation.",
    covers: [
      "Minimum attendance rules",
      "Attendance shortage and condonation",
      "Leave applications",
    ],
    officeOnly: ["Your attendance percentage"],
    examples: [
      "What is the minimum attendance required?",
      "How do I apply for condonation?",
    ],
  },
  {
    slug: "timetable",
    label: "Timetable",
    summary:
      "How class timetables are published and how changes are announced.",
    covers: [
      "Daily and weekly timetable",
      "Timetable changes and substitute classes",
    ],
    officeOnly: ["Today's live timetable changes"],
    examples: ["When do classes start each day?"],
  },
  {
    slug: "faculty",
    label: "Faculty & departments",
    summary: "Departments, heads of department, and where to find them.",
    covers: [
      "Faculty directory",
      "HOD information",
      "Office locations and timings",
    ],
    officeOnly: [],
    examples: ["Who is the head of the computer science department?"],
  },
  {
    slug: "library",
    label: "Library",
    summary: "Library timings, borrowing rules, renewals and fines.",
    covers: [
      "Library timings and rules",
      "Borrowing limits, renewals and reservations",
      "Library fines",
    ],
    officeOnly: ["Your borrowed books and due dates"],
    examples: ["When does the library close?", "How many books can I borrow?"],
  },
  {
    slug: "cafeteria",
    label: "Cafeteria",
    summary: "Cafeteria locations, timings, menu and rules.",
    covers: [
      "Locations and timings",
      "Menu and prices",
      "Cafeteria rules and feedback",
    ],
    officeOnly: ["Your cafeteria balance"],
    examples: ["What time does the cafeteria open?"],
  },
  {
    slug: "transport",
    label: "Transportation",
    summary: "Bus routes, timings, transport fees and rules.",
    covers: [
      "Bus routes, numbers and timings",
      "Pickup and drop locations",
      "Transport fees and rules",
    ],
    officeOnly: ["Route changes announced on the day"],
    examples: ["Which bus goes to the main gate from the railway station?"],
  },
  {
    slug: "hostel",
    label: "Hostel",
    summary: "Hostel rules, fees, mess and leave permissions.",
    covers: [
      "Hostel and mess timings",
      "Hostel fees and fines",
      "Leave, visitor rules and complaints",
    ],
    officeOnly: ["Room allocation"],
    examples: [
      "What are the hostel in-time rules?",
      "What are the visitor rules?",
    ],
  },
  {
    slug: "rules",
    label: "Rules & regulations",
    summary: "Conduct, dress code, anti-ragging and disciplinary procedure.",
    covers: [
      "General, attendance and examination rules",
      "Dress code and campus conduct",
      "Anti-ragging and disciplinary procedures",
      "Digital and social-media rules",
    ],
    officeOnly: [],
    examples: ["What is the dress code?", "What is the anti-ragging policy?"],
  },
  {
    slug: "campus",
    label: "Campus",
    summary: "Buildings, labs, parking and medical facilities.",
    covers: [
      "Campus buildings, classrooms and labs",
      "Parking, restrooms and medical facilities",
    ],
    officeOnly: [],
    examples: ["Where is the medical room?", "Where can I park?"],
  },
  {
    slug: "scholarships",
    label: "Scholarships",
    summary: "Available scholarships, eligibility, deadlines and documents.",
    covers: [
      "Government and college scholarships",
      "Eligibility and required documents",
      "Application deadlines and FAQs",
    ],
    officeOnly: ["Your application status"],
    examples: [
      "Who is eligible for the merit scholarship?",
      "What documents do I need to apply?",
    ],
  },
  {
    slug: "forms",
    label: "Forms & applications",
    summary: "Which form to use for which request, and where it goes.",
    covers: [
      "Leave, bonafide and ID-card replacement forms",
      "Exam, revaluation and hostel forms",
      "Transport and general requests",
    ],
    officeOnly: ["Submitting a form and getting it approved"],
    examples: ["Which form do I need for a bonafide certificate?"],
  },
  {
    slug: "certificates",
    label: "Certificates",
    summary: "Bonafide, study, transfer, character and other certificates.",
    covers: [
      "Bonafide, study, transfer and character certificates",
      "Course completion and provisional certificates",
      "Transcripts",
    ],
    officeOnly: ["Issuing a certificate"],
    examples: ["How long does a bonafide certificate take?"],
  },
  {
    slug: "events",
    label: "Events & activities",
    summary:
      "Clubs, workshops, seminars, competitions, sports and cultural events.",
    covers: [
      "College events and workshops",
      "Clubs, competitions and sports",
      "Registration and event calendar",
    ],
    officeOnly: [],
    examples: ["Which clubs can I join?"],
  },
  {
    slug: "help",
    label: "Help & support",
    summary: "Who to contact for what, including emergencies and grievances.",
    covers: [
      "College office, accounts and examination cell",
      "IT support, library, hostel and transport desks",
      "Grievance cell and emergency contacts",
      "Frequently asked questions",
    ],
    officeOnly: [],
    examples: [
      "Who do I contact for a grievance?",
      "What is the emergency number?",
    ],
  },
];

export const COLLEGE_TOPIC_SLUGS = COLLEGE_TOPICS.map((t) => t.slug);

export function getCollegeTopic(slug: string | null | undefined) {
  if (!slug) return null;
  return COLLEGE_TOPICS.find((t) => t.slug === slug) ?? null;
}

export function isCollegeTopic(value: unknown): value is string {
  return typeof value === "string" && COLLEGE_TOPIC_SLUGS.includes(value);
}

export function topicLabel(slug: string | null | undefined): string {
  return getCollegeTopic(slug)?.label ?? "General";
}

export const NOTICE_KINDS = [
  { slug: "notice", label: "College notice" },
  { slug: "department", label: "Department notice" },
  { slug: "exam", label: "Exam notification" },
  { slug: "holiday", label: "Holiday" },
  { slug: "circular", label: "Circular" },
  { slug: "event", label: "Event" },
  { slug: "deadline", label: "Deadline" },
] as const;

export type NoticeKind = (typeof NOTICE_KINDS)[number]["slug"];

export function isNoticeKind(value: unknown): value is NoticeKind {
  return (
    typeof value === "string" && NOTICE_KINDS.some((k) => k.slug === value)
  );
}

export function noticeKindLabel(slug: string): string {
  return NOTICE_KINDS.find((k) => k.slug === slug)?.label ?? "Notice";
}

export const COLLEGE_SOURCE_TYPES = [
  "document",
  "notice",
  "faq",
  "contact",
  "info",
] as const;

export type CollegeSourceType = (typeof COLLEGE_SOURCE_TYPES)[number];

export const SOURCE_TYPE_LABEL: Record<CollegeSourceType, string> = {
  document: "Documents",
  notice: "Notices",
  faq: "FAQs",
  contact: "Contacts",
  info: "College info",
};

export const COLLEGE_DOC_MEDIA = [
  "application/pdf",
  "text/plain",
  "text/markdown",
] as const;

export const MAX_COLLEGE_DOC_BYTES = 25 * 1024 * 1024;

/** The key college facts staff can fill in, shown on the hub and searchable. */
export const INFO_FIELDS = [
  { key: "name", label: "College name" },
  { key: "address", label: "Address and location" },
  { key: "phone", label: "College phone number" },
  { key: "email", label: "College email" },
  { key: "website", label: "Website" },
  { key: "college_timings", label: "College timings" },
  { key: "office_timings", label: "Office timings" },
  { key: "working_days", label: "Working days" },
  { key: "departments", label: "Departments" },
  { key: "courses", label: "Courses offered" },
  { key: "academic_calendar", label: "Academic calendar summary" },
] as const;

export const ASSISTANT_STARTERS = [
  "When does the library close?",
  "I lost my ID card. What do I do?",
  "What is the minimum attendance required for exams?",
  "How much is the late fee for semester fees?",
];

export const INSUFFICIENT_REPLY =
  "I could not find that in the college documents I have. Please check with the college office, and they will be able to confirm it.";

/** Where a source opens when a student clicks a result or a citation. */
export function sourceHref(
  type: CollegeSourceType,
  id: string,
  page?: number | null,
): string {
  switch (type) {
    case "document":
      return `/api/college/documents/${id}/file${page ? `#page=${page}` : ""}`;
    case "notice":
      return `/college/notices#notice-${id}`;
    case "faq":
      return `/college/help#faq-${id}`;
    case "contact":
      return `/college/help#contact-${id}`;
    case "info":
      return "/college";
  }
}

export function sourceTypeSingular(type: CollegeSourceType): string {
  switch (type) {
    case "document":
      return "Document";
    case "notice":
      return "Notice";
    case "faq":
      return "FAQ";
    case "contact":
      return "Contact";
    case "info":
      return "College info";
  }
}
