import useDocusaurusContext from '@docusaurus/useDocusaurusContext';
import Layout from '@theme/Layout';
import React, { JSX, useEffect, useState } from 'react';
import HeroSection from '../sections/HeroSection';
import ArchitectureTabsSection from '../sections/ArchitectureTabsSection';
import TechnologyDomainSection from '../sections/TechnologyDomainSection';
import NewsSection from '../sections/NewsSection';
import AdditionalResSection from '../sections/AdditionalResSection';
import styles from './index.module.css';

export default function Home(): JSX.Element {
    const { siteConfig } = useDocusaurusContext();
    const [activeSection, setActiveSection] = useState('technology-domains');
    const sections = [
        { id: 'technology-domains', label: 'Reference Architectures' },
        { id: 'architecture-features', label: 'Guidance' },
        { id: 'architecture-news', label: 'Latest News' },
        { id: 'architecture-resources', label: 'Resources' },
    ];
    useEffect(() => {
        const observer = new IntersectionObserver((entries) => {
            const visible = entries.filter((entry) => entry.isIntersecting);
            if (visible.length) setActiveSection(visible[0].target.id);
        }, { rootMargin: '-160px 0px -55% 0px' });
        document.querySelectorAll('[data-home-section]').forEach((section) => observer.observe(section));
        return () => observer.disconnect();
    }, []);
    return (
        <Layout
            // @ts-expect-error - Docusaurus Layout component doesn't officially expose title prop in types, but it's supported
            title=""
            description={siteConfig.tagline}
            metadata={[
                { property: 'og:title', content: 'Welcome to the Architecture Center' },
                { property: 'og:description', content: siteConfig.tagline },
                { property: 'og:type', content: 'website' },
                { property: 'og:url', content: 'https://architecture.learning.sap.com/' },
                { name: 'twitter:card', content: 'summary_large_image' },
                { name: 'twitter:title', content: 'Welcome to the Architecture Center' },
                { name: 'twitter:description', content: siteConfig.tagline },
            ]}
        >
            <main className={`homepage-main ${styles.homepage}`}>
                <HeroSection />
                <nav className={styles.sectionNav} aria-label="On this page">
                    {sections.map(({ id, label }) => (
                        <a key={id} href={`#${id}`}
                            className={activeSection === id ? styles.activeSection : undefined}
                            aria-current={activeSection === id ? 'location' : undefined}
                            onClick={() => setActiveSection(id)}>{label}</a>
                    ))}
                </nav>
                <div data-home-section id="technology-domains" className={styles.section}>
                    <TechnologyDomainSection />
                </div>
                <section data-home-section id="architecture-features" className={`${styles.section} ${styles.features}`}>
                    <div className={styles.sectionHeading}><h2>Explore the Architecture Center</h2></div>
                    <ArchitectureTabsSection />
                </section>
                <div data-home-section id="architecture-news" className={styles.section}>
                    <NewsSection />
                </div>
                <div data-home-section id="architecture-resources" className={`${styles.section} ${styles.resources}`}>
                    <AdditionalResSection />
                </div>
            </main>
        </Layout>
    );
}
