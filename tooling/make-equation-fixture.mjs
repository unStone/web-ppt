import { writeFileSync } from 'node:fs';
const pairs = [
  ['(x^2)/y', '\\frac{x^2}{y}'],
  ['√(3&x)', '\\sqrt[3]{x}'],
  ['∑_(i=1)^(n)▒(x_i)', '\\sum_{i=1}^{n}{x_i}'],
  ['■(a&b@c&d)', '\\begin{matrix}a&b\\\\c&d\\end{matrix}'],
  ['lim_(x→0)', '\\lim_{x\\to0}'],
  ['√(a^2+b^2)', '\\sqrt{a^2+b^2}'],
];
writeFileSync(
  new URL('../fixtures/equation-inputs.json', import.meta.url),
  JSON.stringify({ pairs, invalid: ['√(', 'a_', '\\frac{x}{', '■(a&b@c)', 'x^2^3'] }, null, 2) + '\n',
);
