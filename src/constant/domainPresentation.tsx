import React, { JSX } from 'react';
import {
    FaBrain,
    FaCode,
    FaDatabase,
    FaNetworkWired,
    FaShieldAlt,
} from 'react-icons/fa';

/**
 * Presentation metadata shared by the homepage domain cards
 * (src/sections/TechnologyDomainSection.tsx) and the /docs/ref-arch viewpoint
 * tiles (src/components/ViewpointTiles). Keeping it in one place means the two
 * surfaces can't drift when a domain, partner, or logo asset changes.
 */

// Glyph icons for the technology domains, keyed by the domain id in `techDomain`.
export const domainIcons: Record<string, JSX.Element> = {
    ai: <FaBrain />,
    appdev: <FaCode />,
    data: <FaDatabase />,
    integration: <FaNetworkWired />,
    opsec: <FaShieldAlt />,
};

// Domains that get the accent-gradient treatment.
export const highlightedDomains = new Set(['ai', 'data']);

// Card description shown under a domain's title. Shared by the homepage domain
// cards and the /docs/ref-arch viewpoint tiles so the two read identically.
export const domainCardDescription = (title: string): string =>
    `Explore architectures and best practices for ${title.toLowerCase()}`;

export interface Logo {
    light: string;
    dark?: string;
}

// Partner logo assets (files under static/img/landingPage), keyed by the partner
// id in `techPartners`. `dark` falls back to `light` for single-variant logos.
export const partnerLogos: Record<string, Logo> = {
    aws: { light: 'AC_amazon_logo_light.webp', dark: 'AC_amazon_logo_dark.webp' },
    databricks: { light: 'AC_databricks_logo_light.webp', dark: 'AC_databricks_logo_dark.webp' },
    gcp: { light: 'AC_google_logo.webp' },
    ibm: { light: 'AC_ibm_logo.webp' },
    azure: { light: 'AC_microsoft_logo.webp' },
    nvidia: { light: 'AC_nvidia_logo_light.webp', dark: 'AC_nvidia_logo_dark.webp' },
    snowflake: { light: 'AC_snowflake_logo_light.webp', dark: 'AC_snowflake_logo_dark.webp' },
};
