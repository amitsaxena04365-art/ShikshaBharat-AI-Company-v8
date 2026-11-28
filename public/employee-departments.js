const departmentFloors = {
  "Leadership & Planning": { department: "Leadership & Planning", floor: 6 },
  "Product & UX": { department: "Product & UX", floor: 5 },
  "Frontend Engineering": { department: "Frontend Engineering", floor: 4 },
  "Backend Engineering": { department: "Backend Engineering", floor: 3 },
  "AI & Machine Learning": { department: "AI & Machine Learning", floor: 2 },
  "Mobile App Engineering": { department: "Mobile App Engineering", floor: 1 },
  "QA & Testing": { department: "QA & Testing", floor: 0 },
  "Security & Reliability": { department: "Security & Reliability", floor: 0 },
  "DevOps & Cloud": { department: "DevOps & Cloud", floor: 1 },
  "Research & Documentation": { department: "Research & Documentation", floor: 2 }
};

export function getEmployeeDepartment(name = "", department = "") {
  if (department && departmentFloors[department]) {
    return departmentFloors[department];
  }

  const n = String(name).toLowerCase();

  if (/ceo|strategy|project manager/.test(n))
    return { department: "Leadership & Strategy", floor: 6 };

  if (/frontend|backend|mobile developer|software|ai engineer|agent engineer|api engineer|database|devops|cloud engineer/.test(n))
    return { department: "Engineering & AI", floor: 5 };

  if (/security|quality|qa|bug hunter|code reviewer|accessibility|release manager|technical writer|performance engineer/.test(n))
    return { department: "Platform & Quality", floor: 4 };

  if (/research|education|teaching|training|innovation/.test(n))
    return { department: "Research & Education", floor: 3 };

  if (/designer|creative|content|video|social media|marketing|seo|advertising/.test(n))
    return { department: "Design & Marketing", floor: 2 };

  if (/sales|partnership|e-commerce|booking|finance|hr|customer support|technical support/.test(n))
    return { department: "Business & Support", floor: 1 };

  if (/legal|privacy|compliance|data analyst|business analyst|product manager/.test(n))
    return { department: "Planning, Data & Compliance", floor: 0 };

  return { department: "General Operations", floor: 0 };
}
