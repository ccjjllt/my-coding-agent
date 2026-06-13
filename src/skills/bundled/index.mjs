import { defineSkill } from '../SkillDefinition.mjs'
const bundledSkills = new Map()
function register(skill) { bundledSkills.set(skill.name, skill) }
export function initBundledSkills() {
  register(defineSkill({ name: 'commit', description: 'Stage and commit', aliases: ['cm'], allowedTools: ['Bash', 'FileRead', 'Glob', 'Grep'], getPromptForCommand: (args) => [{ type: 'text', text: 'Analyze staged changes and create git commit.' }] }))
  register(defineSkill({ name: 'simplify', description: 'Simplify code', aliases: ['sim'], allowedTools: ['FileRead', 'FileEdit', 'Grep', 'Glob'], getPromptForCommand: (args) => [{ type: 'text', text: 'Simplify the code: ' + (args || 'current file') }] }))
  register(defineSkill({ name: 'review', description: 'Review code', aliases: ['rv'], allowedTools: ['FileRead', 'Glob', 'Grep', 'Bash'], getPromptForCommand: (args) => [{ type: 'text', text: 'Review the code changes.' }] }))
  register(defineSkill({ name: 'explain', description: 'Explain code', aliases: ['exp'], allowedTools: ['FileRead', 'Grep'], getPromptForCommand: (args) => [{ type: 'text', text: 'Explain the code: ' + (args || 'selection') }] }))
  register(defineSkill({ name: 'test', description: 'Run tests', aliases: ['t'], allowedTools: ['Bash', 'FileRead'], getPromptForCommand: (args) => [{ type: 'text', text: 'Run the test suite' + (args ? ': ' + args : '') }] }))
  register(defineSkill({ name: 'debug', description: 'Debug issue', aliases: ['dbg'], allowedTools: ['FileRead', 'Grep', 'Bash', 'Glob'], getPromptForCommand: (args) => [{ type: 'text', text: 'Debug the issue: ' + (args || 'describe the problem') }] }))
  register(defineSkill({ name: 'init', description: 'Initialize project', aliases: [], allowedTools: ['FileRead', 'FileWrite', 'Glob', 'Bash'], getPromptForCommand: (args) => [{ type: 'text', text: 'Initialize the project.' }] }))
  register(defineSkill({ name: 'remember', description: 'Manage memory', aliases: ['mem'], allowedTools: ['FileRead', 'FileWrite', 'Glob'], getPromptForCommand: (args) => [{ type: 'text', text: 'Review agent memory entries.' }] }))
  register(defineSkill({ name: 'plan', description: 'Create plan', aliases: ['p'], allowedTools: ['FileRead', 'Glob', 'Grep'], context: 'fork', agent: 'Plan', getPromptForCommand: (args) => [{ type: 'text', text: 'Create an implementation plan for: ' + (args || 'the requested feature') }] }))
  register(defineSkill({ name: 'search', description: 'Search codebase', aliases: ['s', 'find'], allowedTools: ['Grep', 'Glob', 'FileRead'], context: 'fork', agent: 'Explore', getPromptForCommand: (args) => [{ type: 'text', text: 'Search for: ' + args }] }))
  register(defineSkill({ name: 'verify', description: 'Verify implementation', aliases: ['vf'], allowedTools: ['FileRead', 'Grep', 'Bash'], context: 'fork', agent: 'verification', getPromptForCommand: (args) => [{ type: 'text', text: 'Verify the implementation: ' + (args || 'recent changes') }] }))
  register(defineSkill({ name: 'status', description: 'Project status', aliases: ['st'], allowedTools: ['Bash'], getPromptForCommand: () => [{ type: 'text', text: 'Show the project status.' }] }))
  register(defineSkill({ name: 'ppt', description: 'Generate PowerPoint presentation', aliases: ['slides'], allowedTools: ['FileRead', 'FileWrite', 'Bash'], getPromptForCommand: (args) => [{ type: 'text', text: 'Create a PowerPoint deck about: ' + args + '. Use Chovy Code tools to write a polished .pptx artifact in the workspace.' }] }))
  return bundledSkills
}
export function getBundledSkills() { if (bundledSkills.size === 0) initBundledSkills(); return bundledSkills }
export function getBundledSkill(name) { return getBundledSkills().get(name) }
