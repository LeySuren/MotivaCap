import React from 'react';
import { useRollStore } from '@/store/useRollStore';
import { resolveThemeMode } from '@/core/themes';

interface RollideaLogoProps {
  className?: string;
  /** Optional explicit mode override (defaults to current resolved Day/Night theme mode) */
  mode?: 'light' | 'dark';
}

/**
 * Dual Day/Night Flat Bubble Inspiration Logo:
 * - Light mode: FLAT 3 (米白纸泡 · Editorial Paper Bubbles)
 * - Dark mode:  FLAT 5 (焦糖咖啡泡 · Sepia Café Bubbles)
 */
export const RollideaLogo: React.FC<RollideaLogoProps> = ({ className = 'h-8 w-8', mode }) => {
  const themeMode = useRollStore((s) => s.settings.themeMode);
  const resolved = mode ?? resolveThemeMode(themeMode);

  if (resolved === 'dark') {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 1024 1024"
        className={className}
        aria-label="MotivaCap Logo"
      >
        <rect width="1024" height="1024" rx="224" fill="#1C1612" />
        <circle cx="216" cy="286" r="86" fill="#C8844E" opacity="0.34" />
        <circle cx="790" cy="256" r="80" fill="#EFE3CE" opacity="0.16" />
        <circle
          cx="834"
          cy="558"
          r="92"
          fill="none"
          stroke="#C8844E"
          strokeWidth="16"
          opacity="0.42"
        />
        <circle cx="226" cy="744" r="96" fill="#EFE3CE" opacity="0.15" />
        <circle cx="724" cy="800" r="62" fill="#C8844E" opacity="0.36" />
        <circle
          cx="410"
          cy="184"
          r="48"
          fill="none"
          stroke="#EFE3CE"
          strokeWidth="14"
          opacity="0.28"
        />
        <circle cx="622" cy="174" r="34" fill="#D49562" opacity="0.55" />
        <circle cx="158" cy="514" r="42" fill="#C8844E" opacity="0.38" />
        <circle cx="510" cy="856" r="34" fill="#EFE3CE" opacity="0.24" />
        <circle cx="876" cy="392" r="30" fill="#D49562" opacity="0.42" />
        <circle cx="498" cy="510" r="236" fill="#F4E8D4" />
        <g transform="translate(498 516) scale(1.54) translate(-100 -100)">
          <path
            d="M 100 24 C 64 24 38 50 38 84 C 38 106 50 121 63 134 C 70 141 73 148 74 156 L 126 156 C 127 148 130 141 137 134 C 150 121 162 106 162 84 C 162 50 136 24 100 24 Z"
            fill="none"
            stroke="#3B281B"
            strokeWidth="14"
            strokeLinejoin="round"
          />
          <path
            d="M 100 56 C 103 76 110 83 130 86 C 110 89 103 96 100 116 C 97 96 90 89 70 86 C 90 83 97 76 100 56 Z"
            fill="#C97B3E"
          />
          <line
            x1="78"
            y1="173"
            x2="122"
            y2="173"
            stroke="#3B281B"
            strokeWidth="13"
            strokeLinecap="round"
          />
          <line
            x1="88"
            y1="191"
            x2="112"
            y2="191"
            stroke="#3B281B"
            strokeWidth="13"
            strokeLinecap="round"
          />
        </g>
        <circle cx="710" cy="676" r="50" fill="#D49562" />
        <circle cx="292" cy="650" r="28" fill="#F4E8D4" opacity="0.72" />
      </svg>
    );
  }

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1024 1024"
      className={className}
      aria-label="MotivaCap Logo"
    >
      <rect width="1024" height="1024" rx="224" fill="#F5F0E6" />
      <rect
        x="26"
        y="26"
        width="972"
        height="972"
        rx="200"
        fill="none"
        stroke="#E2D8C6"
        strokeWidth="10"
      />
      <circle cx="216" cy="286" r="84" fill="#E07B58" />
      <circle cx="792" cy="256" r="84" fill="#E4D9C6" />
      <circle cx="836" cy="558" r="90" fill="none" stroke="#D4C7B2" strokeWidth="16" />
      <circle cx="224" cy="744" r="94" fill="#E4D9C6" />
      <circle cx="724" cy="798" r="60" fill="#E07B58" opacity="0.38" />
      <circle
        cx="412"
        cy="184"
        r="48"
        fill="none"
        stroke="#1E1C1A"
        strokeWidth="14"
        opacity="0.22"
      />
      <circle cx="622" cy="174" r="34" fill="#E07B58" />
      <circle cx="156" cy="514" r="42" fill="#D9CEBB" />
      <circle cx="510" cy="856" r="34" fill="#E07B58" opacity="0.78" />
      <circle cx="876" cy="392" r="28" fill="#1E1C1A" opacity="0.2" />
      <circle cx="498" cy="510" r="236" fill="#1D1C1A" />
      <g transform="translate(498 516) scale(1.54) translate(-100 -100)">
        <path
          d="M 100 24 C 64 24 38 50 38 84 C 38 106 50 121 63 134 C 70 141 73 148 74 156 L 126 156 C 127 148 130 141 137 134 C 150 121 162 106 162 84 C 162 50 136 24 100 24 Z"
          fill="none"
          stroke="#FAF6EE"
          strokeWidth="14"
          strokeLinejoin="round"
        />
        <path
          d="M 100 56 C 103 76 110 83 130 86 C 110 89 103 96 100 116 C 97 96 90 89 70 86 C 90 83 97 76 100 56 Z"
          fill="#E88360"
        />
        <line
          x1="78"
          y1="173"
          x2="122"
          y2="173"
          stroke="#FAF6EE"
          strokeWidth="13"
          strokeLinecap="round"
        />
        <line
          x1="88"
          y1="191"
          x2="112"
          y2="191"
          stroke="#FAF6EE"
          strokeWidth="13"
          strokeLinecap="round"
        />
      </g>
      <circle cx="712" cy="676" r="50" fill="#E07B58" />
      <circle cx="292" cy="650" r="30" fill="#F5F0E6" stroke="#1D1C1A" strokeWidth="10" />
    </svg>
  );
};
