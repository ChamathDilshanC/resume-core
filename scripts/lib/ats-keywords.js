// Keyword vocabulary for ATS keyword coverage and job-description tailoring.
//
// ATS keyword matching is literal: a posting that asks for "Kubernetes" is not
// matched by "container orchestration". Each canonical term lists the aliases
// recruiters and postings commonly use, so coverage is measured on meaning and
// the report can tell the candidate which exact wording the posting uses.
//
// This module only detects terms in text. It never adds a term to a resume.

const TERMS = [
  // Languages
  { term: "Java", category: "Languages" },
  { term: "Python", category: "Languages" },
  { term: "C#", category: "Languages", aliases: ["C Sharp"] },
  { term: "JavaScript", category: "Languages", aliases: ["ECMAScript"] },
  { term: "TypeScript", category: "Languages" },
  { term: "Go", category: "Languages", aliases: ["Golang"], caseSensitive: true },
  { term: "PHP", category: "Languages" },
  { term: "Bash", category: "Languages", aliases: ["Shell scripting", "shell scripts"] },
  { term: "PowerShell", category: "Languages" },
  { term: "SQL", category: "Languages", caseSensitive: true },
  { term: "Kotlin", category: "Languages" },
  { term: "Swift", category: "Languages", caseSensitive: true },
  { term: "Rust", category: "Languages", caseSensitive: true },
  { term: "C++", category: "Languages", aliases: ["CPP"] },
  { term: "Ruby", category: "Languages", caseSensitive: true },
  { term: "Dart", category: "Languages", caseSensitive: true },
  { term: "HCL", category: "Languages", caseSensitive: true },
  { term: "YAML", category: "Languages", caseSensitive: true },

  // Frameworks and runtimes
  { term: ".NET", category: "Frameworks", aliases: [".NET Core", ".NET 8", "dotnet"] },
  { term: "ASP.NET Core", category: "Frameworks", aliases: ["ASP.NET"] },
  { term: "Entity Framework", category: "Frameworks", aliases: ["Entity Framework Core", "EF Core"] },
  { term: "Spring Boot", category: "Frameworks", aliases: ["Spring Framework"] },
  { term: "Node.js", category: "Frameworks", aliases: ["NodeJS"] },
  { term: "Express", category: "Frameworks", aliases: ["Express.js", "ExpressJS"], caseSensitive: true },
  { term: "React", category: "Frameworks", aliases: ["React.js", "ReactJS"] },
  { term: "React Native", category: "Frameworks" },
  { term: "Next.js", category: "Frameworks", aliases: ["NextJS"] },
  { term: "Angular", category: "Frameworks" },
  { term: "Vue.js", category: "Frameworks", aliases: ["Vue", "VueJS"] },
  { term: "Django", category: "Frameworks" },
  { term: "Flask", category: "Frameworks" },
  { term: "FastAPI", category: "Frameworks" },
  { term: "Laravel", category: "Frameworks" },
  { term: "Flutter", category: "Frameworks" },
  { term: "Electron", category: "Frameworks" },
  { term: "Tailwind CSS", category: "Frameworks", aliases: ["Tailwind"] },
  { term: "SQLAlchemy", category: "Frameworks" },

  // Cloud
  { term: "AWS", category: "Cloud", aliases: ["Amazon Web Services"] },
  { term: "Azure", category: "Cloud", aliases: ["Microsoft Azure"] },
  { term: "GCP", category: "Cloud", aliases: ["Google Cloud", "Google Cloud Platform"] },
  { term: "AWS Lambda", category: "Cloud", aliases: ["Lambda"] },
  { term: "Amazon ECS", category: "Cloud", aliases: ["ECS", "Elastic Container Service"] },
  { term: "AWS Fargate", category: "Cloud", aliases: ["Fargate"] },
  { term: "Amazon EKS", category: "Cloud", aliases: ["EKS"] },
  { term: "Amazon EC2", category: "Cloud", aliases: ["EC2"] },
  { term: "Amazon S3", category: "Cloud", aliases: ["S3"] },
  { term: "Amazon SQS", category: "Cloud", aliases: ["SQS"] },
  { term: "Amazon RDS", category: "Cloud", aliases: ["RDS"] },
  { term: "Amazon DynamoDB", category: "Cloud", aliases: ["DynamoDB"] },
  { term: "Amazon CloudWatch", category: "Cloud", aliases: ["CloudWatch"] },
  { term: "Amazon ECR", category: "Cloud", aliases: ["ECR", "Elastic Container Registry"] },
  { term: "IAM", category: "Cloud", aliases: ["Identity and Access Management"], caseSensitive: true },
  { term: "CloudFormation", category: "Cloud" },
  { term: "Serverless", category: "Cloud", impliedBy: ["AWS Lambda", "AWS Fargate"] },
  { term: "Vercel", category: "Cloud" },

  // DevOps and infrastructure
  { term: "Docker", category: "DevOps", aliases: ["Dockerfile", "containerization", "containerized"] },
  { term: "Docker Compose", category: "DevOps" },
  { term: "Kubernetes", category: "DevOps", aliases: ["K8s"] },
  { term: "Helm", category: "DevOps", caseSensitive: true },
  { term: "Terraform", category: "DevOps" },
  { term: "Ansible", category: "DevOps" },
  { term: "Infrastructure as Code", category: "DevOps", aliases: ["IaC"], impliedBy: ["Terraform", "CloudFormation", "Ansible", "Helm"] },
  { term: "CI/CD", category: "DevOps", aliases: ["CI / CD", "CICD", "continuous integration", "continuous delivery", "continuous deployment"] },
  { term: "GitHub Actions", category: "DevOps" },
  { term: "GitLab CI", category: "DevOps", aliases: ["GitLab CI/CD"] },
  { term: "Jenkins", category: "DevOps" },
  { term: "Azure DevOps", category: "DevOps" },
  { term: "Linux", category: "DevOps", aliases: ["Ubuntu", "Unix"] },
  { term: "Nginx", category: "DevOps" },
  { term: "Prometheus", category: "DevOps" },
  { term: "Grafana", category: "DevOps" },
  { term: "Monitoring", category: "DevOps", aliases: ["observability", "alerting"], impliedBy: ["Amazon CloudWatch", "Prometheus", "Grafana"] },
  { term: "Auto Scaling", category: "DevOps", aliases: ["autoscaling", "Application Auto Scaling"] },
  { term: "Networking", category: "DevOps", aliases: ["VPC", "subnets", "security groups"] },
  { term: "Git", category: "DevOps" },
  { term: "GitHub", category: "DevOps" },

  // Data stores and messaging
  { term: "PostgreSQL", category: "Databases", aliases: ["Postgres"] },
  { term: "MySQL", category: "Databases" },
  { term: "MongoDB", category: "Databases", aliases: ["Mongo"] },
  { term: "Redis", category: "Databases" },
  { term: "SQL Server", category: "Databases", aliases: ["MSSQL", "Microsoft SQL Server"] },
  { term: "Oracle", category: "Databases", caseSensitive: true },
  { term: "Supabase", category: "Databases" },
  { term: "Qdrant", category: "Databases" },
  { term: "Elasticsearch", category: "Databases" },
  { term: "Kafka", category: "Databases", aliases: ["Apache Kafka"] },
  { term: "RabbitMQ", category: "Databases" },
  { term: "NoSQL", category: "Databases", impliedBy: ["MongoDB", "Amazon DynamoDB", "Redis"] },

  // Architecture and APIs
  { term: "REST APIs", category: "Architecture", aliases: ["REST API", "RESTful APIs", "RESTful API", "RESTful"] },
  { term: "GraphQL", category: "Architecture" },
  { term: "gRPC", category: "Architecture" },
  { term: "Microservices", category: "Architecture", aliases: ["microservice", "microservices architecture"] },
  { term: "Clean Architecture", category: "Architecture" },
  { term: "CQRS", category: "Architecture" },
  { term: "Design Patterns", category: "Architecture" },
  { term: "System Design", category: "Architecture" },
  { term: "OAuth", category: "Architecture", aliases: ["OAuth 2.0", "OAuth2"] },
  { term: "OpenID Connect", category: "Architecture", aliases: ["OIDC"] },
  { term: "JWT", category: "Architecture", aliases: ["JSON Web Token", "JSON Web Tokens"] },
  { term: "WebSockets", category: "Architecture", aliases: ["WebSocket", "SignalR"] },
  { term: "Authentication", category: "Architecture", aliases: ["authorization", "RBAC", "role-based access"] },

  // AI and data
  { term: "Machine Learning", category: "AI and Data", aliases: ["ML"] },
  { term: "scikit-learn", category: "AI and Data", aliases: ["sklearn"] },
  { term: "RAG", category: "AI and Data", aliases: ["retrieval-augmented generation"], caseSensitive: true },
  { term: "LLM", category: "AI and Data", aliases: ["large language model", "large language models", "LLMs"], caseSensitive: true },
  { term: "Semantic Kernel", category: "AI and Data" },

  // Testing and quality
  { term: "Unit Testing", category: "Testing", aliases: ["unit tests", "unit test"], impliedBy: ["pytest", "Jest", "JUnit", "xUnit"] },
  { term: "Integration Testing", category: "Testing", aliases: ["integration tests"] },
  { term: "Automated Testing", category: "Testing", aliases: ["test automation", "automated tests"], impliedBy: ["pytest", "Jest", "JUnit", "xUnit", "Playwright", "Selenium", "Cypress", "Unit Testing", "Integration Testing", "End-to-End Testing"] },
  { term: "End-to-End Testing", category: "Testing", aliases: ["E2E", "end-to-end tests"] },
  { term: "pytest", category: "Testing" },
  { term: "Jest", category: "Testing", caseSensitive: true },
  { term: "JUnit", category: "Testing" },
  { term: "xUnit", category: "Testing" },
  { term: "Playwright", category: "Testing" },
  { term: "Selenium", category: "Testing" },
  { term: "Cypress", category: "Testing" },
  { term: "Postman", category: "Testing" },
  { term: "TDD", category: "Testing", aliases: ["test-driven development"], caseSensitive: true },
  { term: "Debugging", category: "Testing", aliases: ["troubleshooting"] },

  // Practices
  { term: "Agile", category: "Practices" },
  { term: "Scrum", category: "Practices" },
  { term: "SDLC", category: "Practices", aliases: ["software development life cycle", "software development lifecycle"] },
  { term: "OOP", category: "Practices", aliases: ["object-oriented programming", "object oriented programming", "object-oriented"] },
  { term: "Data Structures and Algorithms", category: "Practices", aliases: ["data structures", "algorithms", "DSA"] },
  { term: "Code Review", category: "Practices", aliases: ["code reviews", "peer reviews", "peer code reviews"] },
  { term: "Documentation", category: "Practices", aliases: ["technical documentation"] },
  { term: "Security", category: "Practices", aliases: ["secure coding", "DevSecOps"] },
  { term: "Performance Optimization", category: "Practices", aliases: ["performance tuning"] },
];

// Keyword expectations for a target role when no job description is supplied.
// Matched against basics.label (or TARGET_ROLE); the first matching profile wins.
const ROLE_PROFILES = [
  {
    id: "devops",
    pattern: /\b(dev\s*ops|devsecops|sre|site reliability|platform engineer|cloud engineer|infrastructure|release engineer)\b/i,
    terms: ["Linux", "Bash", "Docker", "Kubernetes", "Terraform", "Infrastructure as Code", "CI/CD", "GitHub Actions",
      "AWS", "Azure", "Monitoring", "Networking", "Git", "Python", "Automated Testing", "Security"],
  },
  {
    id: "data-ml",
    pattern: /\b(machine learning|ml engineer|data scientist|data engineer|ai engineer|mlops)\b/i,
    terms: ["Python", "Machine Learning", "scikit-learn", "SQL", "PostgreSQL", "Docker", "AWS", "REST APIs",
      "Automated Testing", "Git", "CI/CD", "LLM"],
  },
  {
    id: "mobile",
    pattern: /\b(mobile|android|ios|flutter|react native)\b/i,
    terms: ["Flutter", "Dart", "React Native", "TypeScript", "Kotlin", "Swift", "REST APIs", "Git", "Unit Testing", "CI/CD"],
  },
  {
    id: "frontend",
    pattern: /\b(front[\s-]?end|ui engineer|react developer|web developer)\b/i,
    terms: ["JavaScript", "TypeScript", "React", "Next.js", "Tailwind CSS", "REST APIs", "Unit Testing", "End-to-End Testing",
      "Git", "Performance Optimization", "Agile"],
  },
  {
    id: "dotnet",
    pattern: /(\.net|c#|asp\.net)/i,
    terms: ["C#", ".NET", "ASP.NET Core", "Entity Framework", "SQL Server", "REST APIs", "Microservices", "Unit Testing",
      "Azure", "Docker", "Git", "Agile"],
  },
  {
    id: "java",
    pattern: /\b(java|spring)\b/i,
    terms: ["Java", "Spring Boot", "REST APIs", "Microservices", "SQL", "PostgreSQL", "JUnit", "Unit Testing", "Docker",
      "Git", "Agile", "OOP"],
  },
  {
    id: "backend",
    pattern: /\b(back[\s-]?end|api engineer|server[\s-]side)\b/i,
    terms: ["REST APIs", "Microservices", "SQL", "PostgreSQL", "Redis", "Docker", "Authentication", "Unit Testing",
      "CI/CD", "Git", "AWS", "System Design"],
  },
  {
    id: "software-engineer",
    pattern: /\b(software|full[\s-]?stack|developer|programmer|engineer)\b/i,
    terms: ["JavaScript", "TypeScript", "React", "Node.js", "REST APIs", "SQL", "Git", "Unit Testing", "CI/CD", "Docker",
      "Agile", "OOP", "Data Structures and Algorithms"],
  },
];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function compilePattern(variant, caseSensitive) {
  // Word boundaries that also work for terms starting or ending in symbols
  // (".NET", "C#", "C++", "CI/CD", "Node.js").
  return new RegExp(`(?<![A-Za-z0-9])${escapeRegex(variant)}(?![A-Za-z0-9+#])`, caseSensitive ? "g" : "gi");
}

const COMPILED = TERMS.map((entry) => ({
  ...entry,
  patterns: [entry.term, ...(entry.aliases || [])].map((variant) => compilePattern(variant, Boolean(entry.caseSensitive))),
}));
const BY_TERM = new Map(COMPILED.map((entry) => [entry.term.toLowerCase(), entry]));

function countTerm(entry, text) {
  const starts = new Set();
  for (const pattern of entry.patterns) {
    for (const match of String(text || "").matchAll(pattern)) starts.add(match.index);
  }
  // A phrase such as ".NET 8" matches both ".NET" and the ".NET 8" alias at the
  // same position: count each position once.
  return starts.size;
}

// Returns the vocabulary terms present in text, most frequent first:
// [{ term, category, count }].
function extractTerms(text) {
  const found = [];
  for (const entry of COMPILED) {
    const count = countTerm(entry, text);
    if (count > 0) found.push({ term: entry.term, category: entry.category, count });
  }
  // Overlapping terms are all kept: "React Native" also satisfies a literal
  // "React" search, and a posting that says "Docker Compose" also says "Docker".
  return found.sort((a, b) => b.count - a.count || a.term.localeCompare(b.term));
}

function hasTerm(term, text) {
  const entry = BY_TERM.get(String(term).toLowerCase());
  if (!entry) return compilePattern(String(term), false).test(String(text || ""));
  return countTerm(entry, text) > 0;
}

// Terms whose presence implies this one (Terraform is Infrastructure as Code).
// An ATS search is literal, so an implied term is NOT counted as present; it
// tells the candidate the plain wording they can truthfully add.
function impliedEvidence(term, text) {
  const entry = BY_TERM.get(String(term).toLowerCase());
  return (entry?.impliedBy || []).filter((related) => hasTerm(related, text));
}

function roleProfileFor(role) {
  const value = String(role || "");
  if (!value.trim()) return null;
  return ROLE_PROFILES.find((profile) => profile.pattern.test(value)) || null;
}

module.exports = { TERMS, ROLE_PROFILES, extractTerms, hasTerm, impliedEvidence, roleProfileFor };
