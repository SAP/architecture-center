import React, { JSX, useEffect, useRef } from 'react';
import Link from '@docusaurus/Link';
import { useLocation } from '@docusaurus/router';
import { useBaseUrlUtils } from '@docusaurus/useBaseUrl';
import { ThemedComponent, useWindowSize } from '@docusaurus/theme-common';
import { useNavbarMobileSidebar } from '@docusaurus/theme-common/internal';
import { FaCode, FaHandshake, FaUsers, FaArchive } from 'react-icons/fa';
import { techDomain, techPartners } from '@site/src/constant/constants';
import {
    domainIcons,
    highlightedDomains,
    partnerLogos,
    domainCardDescription,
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
            // Identical to the homepage domain cards (shared helper) for consistent copy.
            description: domainCardDescription(d.title),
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
            // Same "Explore architectures and best practices for X" pattern as the
            // domain cards; partner names keep their brand casing (proper nouns).
            description: `Explore architectures and best practices for ${p.title}`,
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
                description: 'Explore architectures contributed by the SAP Architecture Center community',
                query: '?communityContent=true',
                icon: <FaUsers />,
            },
            {
                title: 'Archived Documents',
                description: 'Explore reference architectures that have been retired or superseded',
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
    const location = useLocation();
    const drawerFocusRequest = useRef<{
        trigger: HTMLAnchorElement;
        destination: URL;
        focused: boolean;
    } | null>(null);

    useEffect(() => {
        const request = drawerFocusRequest.current;
        if (!request) return;

        if (!mobileSidebar.shown) {
            if (request.focused && request.trigger.isConnected) {
                request.trigger.focus({ preventScroll: true });
            }
            drawerFocusRequest.current = null;
            return;
        }

        if (
            request.focused ||
            location.pathname !== request.destination.pathname ||
            location.search !== request.destination.search
        ) return;

        // Docusaurus can replace the menu while applying filters. Wait for a
        // focusable results region and follow replacement until focus settles.
        let focusedResults: HTMLElement | null = null;
        let frame: number | undefined;
        const focusResults = () => {
            frame = undefined;
            const results = document.querySelector<HTMLElement>('[data-viewpoint-results]');
            if (!results || results.closest('[inert]')) return;
            if (request.focused && (
                focusedResults?.isConnected || document.activeElement !== document.body
            )) return;

            results.focus();
            if (document.activeElement === results) {
                request.focused = true;
                focusedResults = results;
            }
        };
        const scheduleFocus = () => {
            if (frame === undefined) frame = window.requestAnimationFrame(focusResults);
        };
        const observer = new MutationObserver(scheduleFocus);
        observer.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['inert', 'class'],
        });
        scheduleFocus();
        return () => {
            observer.disconnect();
            if (frame !== undefined) window.cancelAnimationFrame(frame);
        };
    }, [mobileSidebar.shown, location.pathname, location.search]);

    const handleViewpointClick: React.MouseEventHandler<HTMLAnchorElement> = (event) => {
        if (
            windowSize === 'mobile' &&
            !mobileSidebar.shown &&
            !event.defaultPrevented &&
            event.button === 0 &&
            !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey
        ) {
            drawerFocusRequest.current = {
                trigger: event.currentTarget,
                destination: new URL(event.currentTarget.href),
                focused: false,
            };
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
