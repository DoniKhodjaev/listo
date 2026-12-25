/** Буква «О» с загнутым уголком: лист, круглый оттиск и первая буква названия на обоих языках */
export function Logo() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <defs><linearGradient id="logo-blue" x1="0" y1="0" x2="0" y2="1"><stop stopColor="#3a9bff" /><stop offset="1" stopColor="#0062e0" /></linearGradient></defs>
      <rect width="32" height="32" rx="8.4" fill="url(#logo-blue)" />
      <path fill="#fff" fillRule="evenodd" d="M16 5.800h4.300l5.900 5.900V16A10.200 10.200 0 1 1 16 5.800zm0 5.500a4.700 4.700 0 1 0 0 9.400 4.700 4.700 0 0 0 0-9.400z" />
      <path fill="#9cc9ff" d="M20.300 5.800l5.900 5.900h-4.100a1.800 1.800 0 0 1-1.800-1.800z" />
    </svg>
  );
}
