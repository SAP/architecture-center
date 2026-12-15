import React, { JSX } from 'react';
import Link from '@docusaurus/Link';
import useBaseUrl, { useBaseUrlUtils } from '@docusaurus/useBaseUrl';
import { ThemedComponent, useWindowSize } from '@docusaurus/theme-common';
import { useNavbarMobileSidebar } from '@docusaurus/theme-common/internal';
import {
    FaBrain,
    FaCode,
    FaDatabase,
    FaNetworkWired,
    FaShieldAlt,
    FaUsers,
    FaArchive,
} from 'react-icons/fa';
import { techDomain, techPartners } from '@site/src/constant/constants';
import styles from './index.module.css';

// Icons for the Technology Domain tiles, keyed by the domain id used across the
// site (same mapping the homepage domain cards use).
const domainIcons: Record<string, JSX.Element> = {
    ai: <FaBrain />,
    appdev: <FaCode />,
    data: <FaDatabase />,
    integration: <FaNetworkWired />,
    opsec: <FaShieldAlt />,
};

// Domains that get the accent gradient treatment on the homepage; mirrored here.
const highlightedDomains = new Set(['ai', 'data']);

// Partner logos (files under static/img/landingPage), keyed by partner id, with
// light/dark variants matching the homepage. `dark` falls back to `light` when a
// partner only ships a single logo.
interface Logo {
    light: string;
    dark?: string;
}
const partnerLogos: Record<string, Logo> = {
    aws: { light: 'AC_amazon_logo_light.webp', dark: 'AC_amazon_logo_dark.webp' },
    databricks: { light: 'AC_databricks_logo_light.webp', dark: 'AC_databricks_logo_dark.webp' },
    gcp: { light: 'AC_google_logo.webp' },
    ibm: { light: 'AC_ibm_logo.webp' },
    azure: { light: 'AC_microsoft_logo.webp' },
    nvidia: { light: 'AC_nvidia_logo_light.webp', dark: 'AC_nvidia_logo_dark.webp' },
    snowflake: { light: 'AC_snowflake_logo_light.webp', dark: 'AC_snowflake_logo_dark.webp' },
};

interface Tile {
    title: string;
    description: string;
    // Query string (including leading "?") appended to the /docs/ref-arch path.
    // Each one activates an existing sidebar filter.
    query: string;
    // A tile shows either a glyph icon or a (theme-aware) logo.
    icon?: JSX.Element;
    logo?: Logo;
    highlighted?: boolean;
}

interface ViewpointGroup {
    heading: string;
    subtitle?: string;
    tiles: Tile[];
}

const groups: ViewpointGroup[] = [
    {
        heading: 'Technology Domains',
        subtitle: 'Explore architectures for different technology domains',
        tiles: techDomain.map((d) => ({
            title: d.title,
            description: `Reference architectures and best practices across ${d.title}.`,
            query: `?expanded=${d.id}`,
            icon: domainIcons[d.id] ?? <FaCode />,
            highlighted: highlightedDomains.has(d.id),
        })),
    },
    {
        heading: 'Technology Partners',
        subtitle: 'Innovating with trusted technology partners',
        tiles: techPartners.map((p) => ({
            title: p.title,
            description: `Reference architectures built together with ${p.title}.`,
            query: `?partners=${p.id}`,
            logo: partnerLogos[p.id],
        })),
    },
    {
        heading: 'Other Viewpoints',
        tiles: [
            {
                title: 'Community Content',
                description: 'Architectures contributed by the SAP Architecture Center community.',
                query: '?communityContent=true',
                icon: <FaUsers />,
            },
            {
                title: 'Archived Documents',
                description: 'Reference architectures that have been retired or superseded.',
                query: '?archive=true',
                icon: <FaArchive />,
            },
        ],
    },
];

function ViewpointCard({ tile, baseUrl, onClick }: {
    tile: Tile;
    baseUrl: string;
    onClick: React.MouseEventHandler<HTMLAnchorElement>;
}): JSX.Element {
    const { withBaseUrl } = useBaseUrlUtils();
    const { logo } = tile;

    return (
        <Link
            to={`${baseUrl}${tile.query}`}
            className={`${styles.card} ${tile.highlighted ? styles.highlighted : ''}`}
            onClick={onClick}
        >
            {logo ? (
                <div className={styles.cardLogo}>
                    {/* Theme the wrapper so markdown image styles cannot reveal the inactive logo. */}
                    <ThemedComponent>
                        {({ theme, className }) => (
                            <span className={className}>
                                <img
                                    alt={`${tile.title} logo`}
                                    className={styles.logoImg}
                                    src={withBaseUrl(`/img/landingPage/${
                                        theme === 'dark' ? logo.dark ?? logo.light : logo.light
                                    }`)}
                                />
                            </span>
                        )}
                    </ThemedComponent>
                </div>
            ) : (
                <div className={styles.cardIcon}>{tile.icon}</div>
            )}
            <h3 className={styles.cardTitle}>{tile.title}</h3>
            <p className={styles.cardDescription}>{tile.description}</p>
            <span className={styles.viewLink}>
                <span className={styles.viewLinkText}>View architectures</span>
                <span className={styles.viewLinkArrow}>→</span>
            </span>
        </Link>
    );
}

export default function ViewpointTiles(): JSX.Element {
    const baseUrl = useBaseUrl('/docs/ref-arch');
    const windowSize = useWindowSize();
    const mobileSidebar = useNavbarMobileSidebar();

    const handleViewpointClick: React.MouseEventHandler<HTMLAnchorElement> = (event) => {
        if (
            windowSize === 'mobile' &&
            !mobileSidebar.shown &&
            !event.defaultPrevented &&
            event.button === 0 &&
            !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
        ) {
            mobileSidebar.toggle();
        }
    };

    return (
        <div className={styles.viewpoints}>
            {groups.map((group) => (
                <section key={group.heading} className={styles.group}>
                    <h2 className={styles.groupHeading}>{group.heading}</h2>
                    {group.subtitle && <p className={styles.groupSubtitle}>{group.subtitle}</p>}
                    <div className={styles.grid}>
                        {group.tiles.map((tile) => (
                            <ViewpointCard
                                key={tile.query}
                                tile={tile}
                                baseUrl={baseUrl}
                                onClick={handleViewpointClick}
                            />
                        ))}
                    </div>
                </section>
            ))}
        </div>
    );
}
