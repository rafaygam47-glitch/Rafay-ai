interface RafayLogoProps {
  size?: number;
  className?: string;
}

export function RafayLogo({ size = 28, className = '' }: RafayLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient
          id="rafay-facet-primary"
          x1="4"
          y1="4"
          x2="36"
          y2="36"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#1D4ED8" />
          <stop offset="55%" stopColor="#2563EB" />
          <stop offset="100%" stopColor="#0EA5E9" />
        </linearGradient>
        <linearGradient
          id="rafay-facet-secondary"
          x1="20"
          y1="4"
          x2="20"
          y2="36"
          gradientUnits="userSpaceOnUse"
        >
          <stop offset="0%" stopColor="#60A5FA" />
          <stop offset="100%" stopColor="#1E40AF" />
        </linearGradient>
      </defs>

      {/* Outer crisp octagonal prism frame */}
      <rect
        x="2"
        y="2"
        width="36"
        height="36"
        rx="10"
        fill="#09090B"
      />

      {/* Left architectural wing */}
      <path
        d="M20 7C19.2 13.8 13.8 19.2 7 20C13.8 20.8 19.2 26.2 20 33C20.8 26.2 26.2 20.8 33 20C26.2 19.2 20.8 13.8 20 7Z"
        fill="url(#rafay-facet-primary)"
      />

      {/* Inner precision diamond facet */}
      <path
        d="M20 12.5L23.5 20L20 27.5L16.5 20L20 12.5Z"
        fill="url(#rafay-facet-secondary)"
      />

      {/* Center focal core */}
      <circle cx="20" cy="20" r="2.2" fill="#FFFFFF" />
    </svg>
  );
}
