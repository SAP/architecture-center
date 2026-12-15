import React, { JSX } from 'react';
import Link from '@docusaurus/Link';
import { useBaseUrlUtils } from '@docusaurus/useBaseUrl';
import { ThemedComponent, useWindowSize } from '@docusaurus/theme-common';
import { useNavbarMobileSidebar } from '@docusaurus/theme-common/internal';
import { FaCode, FaHandshake, FaUsers, FaArchive } from 'react-icons/fa';
import { techDomain, techPartners } from '@site/src/constant/constants';
import {
    domainIcons,
    highlightedDomains,
    partnerLogos,
    type Logo,
} from '@site/src/constant/domainPresentation';
import styles from './index.module.css';

interface Tile {
    title: string;
    description: string;
    // Query string (including leading "?") appended to the /docs/ref-arch path.
    // Each one activates an existing sidebar filter.
    query: string;
    // A tile shows a (theme-aware) logo when one is available, otherwise the
    // glyph icon as a fallback, so a missing logo never renders an empty box.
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
            // Title sits mid-sentence (not at the end) so abbreviated names like
            // "Application Dev. & Automation" don't read as a trailing-period cut-off.
            description: `Reference architectures and best practices for the ${d.title} domain.`,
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
            // Fallback glyph if a partner has no logo asset, so the tile is never empty.
            icon: <FaHandshake />,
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

function ViewpointCard({ tile, onClick }: {
    tile: Tile;
    onClick: React.MouseEventHandler<HTMLAnchorElement>;
}): JSX.Element {
    const { withBaseUrl } = useBaseUrlUtils();
    const { logo } = tile;
    // Concise link name (title) via aria-label, with the description exposed to AT
    // as the link's description rather than swallowed into a verbose name.
    const descriptionId = React.useId();

    return (
        <Link
            to={withBaseUrl(`/docs/ref-arch${tile.query}`)}
            className={`${styles.card} ${tile.highlighted ? styles.highlighted : ''}`}
            aria-label={tile.title}
            aria-describedby={descriptionId}
            onClick={onClick}
        >
            {logo ? (
                <div className={styles.cardLogo}>
                    {/* Theme the wrapper so markdown image styles cannot reveal the inactive logo. */}
                    <ThemedComponent>
                        {({ theme, className }) => (
                            <span className={className}>
                                {/* Decorative: the title conveys the partner, so the logo is not re-announced. */}
                                <img
                                    alt=""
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
                <div className={styles.cardIcon} aria-hidden="true">{tile.icon}</div>
            )}
            <h3 className={styles.cardTitle}>{tile.title}</h3>
            <p id={descriptionId} className={styles.cardDescription}>{tile.description}</p>
            <span className={styles.viewLink} aria-hidden="true">
                <span className={styles.viewLinkText}>View Architectures</span>
                <span className={styles.viewLinkArrow}>→</span>
            </span>
        </Link>
    );
}

export default function ViewpointTiles(): JSX.Element {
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
                                onClick={handleViewpointClick}
                            />
                        ))}
                    </div>
                </section>
            ))}
        </div>
    );
}
