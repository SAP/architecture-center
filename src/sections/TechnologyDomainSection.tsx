import React, { JSX } from 'react';
import { Title, Text } from '@ui5/webcomponents-react';
import { techDomain } from '../constant/constants';
import { domainIcons, highlightedDomains, partnerLogos } from '../constant/domainPresentation';
import Link from '@docusaurus/Link';
import useBaseUrl from '@docusaurus/useBaseUrl';
import { FaCode } from 'react-icons/fa';
import { useSidebarFilterStore } from '@site/src/store/sidebar-store';
import { useColorMode } from '@docusaurus/theme-common';
import { useHistory } from '@docusaurus/router';
import styles from './TechnologyDomainSection.module.css';

interface DomainCardProps {
    domain: {
        id: string;
        title: string;
        icon: string;
    };
    onNavigationStart: () => void;
}

function DomainCard({ domain, onNavigationStart }: DomainCardProps): JSX.Element {
    const docsUrl = useBaseUrl('/docs/ref-arch');
    const isHighlighted = highlightedDomains.has(domain.id);

    const handlePointerDown = () => {
        onNavigationStart();
    };

    return (
        <Link
            to={`${docsUrl}?expanded=${domain.id}`}
            className={`${styles.domainCard} ${isHighlighted ? styles.highlighted : ''}`}
            onPointerDown={handlePointerDown}
        >
            <div className={styles.domainIcon}>
                {domainIcons[domain.id] || <FaCode />}
            </div>
            <h3 className={styles.domainTitle}>{domain.title}</h3>
            <p className={styles.domainDescription}>
                Explore architectures and best practices for {domain.title.toLowerCase()}
            </p>
            <span className={styles.viewLink}>
                <span className={styles.viewLinkText}>View Architectures</span>
                <span className={styles.viewLinkArrow}>→</span>
            </span>
        </Link>
    );
}

interface LogoItem {
    name: string;
    // Partner id into the shared `partnerLogos` / `techPartners` maps.
    id: string;
}

// Carousel order is intentional (visual); image filenames and the partner filter
// are derived from the shared partnerLogos map so they can't drift from the tiles.
const logos: LogoItem[] = [
    { name: 'NVIDIA', id: 'nvidia' },
    { name: 'Microsoft', id: 'azure' },
    { name: 'IBM', id: 'ibm' },
    { name: 'Google', id: 'gcp' },
    { name: 'Databricks', id: 'databricks' },
    { name: 'Amazon', id: 'aws' },
    { name: 'Snowflake', id: 'snowflake' },
];

export default function TechnologyDomainSection(): JSX.Element {
    const { colorMode } = useColorMode();
    const docsUrl = useBaseUrl('/docs/ref-arch');
    const imgBaseUrl = useBaseUrl('/img/landingPage/');
    const history = useHistory();
    const setPartners = useSidebarFilterStore((state) => state.setPartners);
    const [isNavigating, setIsNavigating] = React.useState(false);

    // Disable scroll-snap when navigating to prevent interference
    React.useEffect(() => {
        if (isNavigating) {
            const originalHtmlSnap = document.documentElement.style.scrollSnapType;
            const originalBodySnap = document.body.style.scrollSnapType;

            document.documentElement.style.scrollSnapType = 'none';
            document.body.style.scrollSnapType = 'none';

            const timer = setTimeout(() => {
                document.documentElement.style.scrollSnapType = originalHtmlSnap;
                document.body.style.scrollSnapType = originalBodySnap;
                setIsNavigating(false);
            }, 300);

            return () => {
                clearTimeout(timer);
                document.documentElement.style.scrollSnapType = originalHtmlSnap;
                document.body.style.scrollSnapType = originalBodySnap;
            };
        }
    }, [isNavigating]);

    // Helper function to get image URL with baseUrl
    const getImg = (name: string) => `${imgBaseUrl}${name}`;

    function renderLogo(item: LogoItem, idx: number, isDuplicate = false) {
        const logo = partnerLogos[item.id];
        // Guard the shared-map lookup so a missing/renamed id degrades gracefully
        // instead of throwing and taking down the whole section (parity with ViewpointTiles).
        if (!logo) return null;
        const imgSrc = colorMode === 'dark' && logo.dark ? getImg(logo.dark) : getImg(logo.light);
        const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
            e.preventDefault();

            const partners = [item.id];

            // Set the global store - only partners filter now
            setPartners(partners);

            // Build query string - only partners
            const params = new URLSearchParams();
            params.set('partners', partners.join(','));

            history.push(`${docsUrl}?${params.toString()}`);
        };

        return (
            <div key={`logo-${idx}-${isDuplicate ? 'dup' : 'orig'}`} className={styles.logoWrapper}>
                <a
                    href="#"
                    onClick={handleClick}
                >
                    <img src={imgSrc} alt={item.name} className={styles.logoImg} />
                </a>
            </div>
        );
    }

    return (
        <section id="technology-domains" className={styles.domainSection}>
            <div className={styles.container}>
                <Title level="H1" className={styles.title}>
                    Technology Domains
                </Title>
                <Text className={styles.subtitle}>Explore architectures for different technology domains</Text>

                <div className={styles.domainsGrid}>
                    {techDomain.map((domain) => (
                        <DomainCard
                            key={domain.id}
                            domain={domain}
                            onNavigationStart={() => setIsNavigating(true)}
                        />
                    ))}
                </div>

                {/* Trusted Technology Partners Section */}
                <div className={styles.partnersContainer}>
                    <Text className={styles.partnersTitle}>Innovating with trusted technology partners</Text>

                    <div className={styles.carouselLogo}>
                        <div className={styles.carouselTrack}>
                            {/* Render logos three times for seamless infinite scroll */}
                            {logos.map((logo, idx) => renderLogo(logo, idx, false))}
                            {logos.map((logo, idx) => renderLogo(logo, idx, true))}
                            {logos.map((logo, idx) => renderLogo(logo, idx + 100, true))}
                        </div>
                    </div>

                    {/* Static vertical list (mobile) */}
                    <div className={styles.logoList}>{logos.map((logo, idx) => renderLogo(logo, idx))}</div>
                </div>
            </div>
        </section>
    );
}