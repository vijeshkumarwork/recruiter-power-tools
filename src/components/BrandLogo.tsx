export function BrandLogo({ className = 'w-8 h-8' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      {/* Connecting edges matching the constellation mark */}
      <g stroke="#2a62c9" strokeWidth="1.45" strokeLinecap="round">
        <line x1="8" y1="9" x2="17" y2="12" />
        <line x1="25.5" y1="6.5" x2="17" y2="12" />
        <line x1="17" y1="12" x2="15" y2="20" />
        <line x1="8" y1="9" x2="15" y2="20" />
        <line x1="5.5" y1="22.5" x2="15" y2="20" />
        <line x1="17" y1="12" x2="27" y2="19.5" />
        <line x1="15" y1="20" x2="27" y2="19.5" />
        <line x1="27" y1="19.5" x2="30" y2="11.5" />
        <line x1="15" y1="20" x2="19.5" y2="29" />
        <line x1="27" y1="19.5" x2="19.5" y2="29" />
        <line x1="5.5" y1="22.5" x2="11.5" y2="27.5" />
        <line x1="15" y1="20" x2="11.5" y2="27.5" />
      </g>
      {/* Hollow & crisp nodes */}
      <g fill="#ffffff" stroke="#2859c5" strokeWidth="1.5">
        <circle cx="8" cy="9" r="2.2" />
        <circle cx="25.5" cy="6.5" r="2.1" />
        <circle cx="30" cy="11.5" r="1.5" />
        <circle cx="17" cy="12" r="2.6" />
        <circle cx="15" cy="20" r="2.5" />
        <circle cx="5.5" cy="22.5" r="2.1" />
        <circle cx="11.5" cy="27.5" r="1.5" />
        <circle cx="19.5" cy="29" r="2.2" />
        <circle cx="27" cy="19.5" r="2.3" />
      </g>
    </svg>
  );
}
