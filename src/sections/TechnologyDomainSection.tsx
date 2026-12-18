import React, { JSX } from 'react';
import { Text } from '@ui5/webcomponents-react';
import { techDomain } from '../constant/constants';
import { domainIcons, highlightedDomains, partnerLogos, domainCardDescription } from '../constant/domainPresentation';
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
}

function DomainCard({ domain }: DomainCardProps): JSX.Element {
    const docsUrl = useBaseUrl('/docs/ref-arch');
    const isHighlighted = highlightedDomains.has(domain.id);

    return (
        <Link
            to={`${docsUrl}?expanded=${domain.id}`}
            className={`${styles.domainCard} ${isHighlighted ? styles.highlighted : ''}`}
        >
            <div className={styles.domainIcon}>
                {domainIcons[domain.id] || <FaCode />}
            </div>
            <h3 className={styles.domainTitle}>{domain.title}</h3>
            <p className={styles.domainDescription}>
                {domainCardDescription(domain.title)}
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

// Image filenames and the partner filter use the shared partnerLogos map.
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
    // Helper function to get image URL with baseUrl
    const getImg = (name: string) => `${imgBaseUrl}${name}`;

    function renderLogo(item: LogoItem) {
        const logo = partnerLogos[item.id];
        // Guard the shared-map lookup so a missing/renamed id degrades gracefully
        // instead of throwing and taking down the whole section (parity with ViewpointTiles).
        if (!logo) return null;
        const imgSrc = colorMode === 'dark' && logo.dark ? getImg(logo.dark) : getImg(logo.light);
        const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
            if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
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
            <div key={item.id} className={styles.logoWrapper}>
                <a
                    href={`${docsUrl}?partners=${item.id}`}
                    onClick={handleClick}
                >
                    <img src={imgSrc} alt={item.name} className={styles.logoImg} />
                </a>
            </div>
        );
    }

    return (
        <section className={styles.domainSection}>
            <div className={styles.container}>
                <h2 className={styles.title}>
                    Technology Domains
                </h2>
                <Text className={styles.subtitle}>Explore architectures for different technology domains</Text>

                <div className={styles.domainsGrid}>
                    {techDomain.map((domain) => (
                        <DomainCard
                            key={domain.id}
                            domain={domain}
                        />
                    ))}
                </div>

                {/* Trusted Technology Partners Section */}
                <div className={styles.partnersContainer}>
                    <Text className={styles.partnersTitle}>Innovating with trusted technology partners</Text>

                    <div className={styles.logoList}>{logos.map(renderLogo)}</div>
                </div>
            </div>
        </section>
    );
}
