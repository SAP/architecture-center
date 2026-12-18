import React, { JSX } from 'react';
import Link from '@docusaurus/Link';
import { useHistory } from '@docusaurus/router';
import { BrainCircuit, Database, Layers3, Network, Search } from 'lucide-react';
import styles from './HeroSection.module.css';

export default function HeroSection(): JSX.Element {
    const history = useHistory();
    const handleSearch = (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const query = String(new FormData(event.currentTarget).get('q') || '').trim();
        if (query) history.push(`/search?${new URLSearchParams({ q: query })}`);
    };
    return (
        <section className={styles.hero} aria-labelledby="architecture-center-title">
            <div className={styles.container}>
                <div className={styles.content}>
                    <p className={styles.eyebrow}>SAP ARCHITECTURE CENTER</p>
                    <h1 id="architecture-center-title">SAP <span>Architecture Center</span></h1>
                    <p className={styles.subtitle}>
                        Empowering architects and developers to design, integrate, and optimize SAP Solutions through best practices, reference architectures, and community-driven guidance.
                    </p>
                    <form action="/search" method="get" onSubmit={handleSearch} className={styles.search} role="search">
                        <label htmlFor="architecture-search" className={styles.srOnly}>Search the Architecture Center</label>
                        <input id="architecture-search" name="q" type="search" placeholder="What are you looking for?" required />
                        <button type="submit" aria-label="Search"><Search size={20} /></button>
                    </form>
                    <div className={styles.actions}>
                        <Link to="/docs/ref-arch" className={styles.primaryButton}>Browse Architectures</Link>
                        <Link to="/docs/community/intro" className={styles.secondaryButton}>Community of Practice <span aria-hidden="true">→</span></Link>
                    </div>
                </div>
                <div className={styles.visual} aria-hidden="true">
                    <div className={styles.orbit} />
                    <svg viewBox="0 0 440 320" className={styles.connections}>
                        <path d="M220 90V160M92 220H220V160H348V220M220 160V280" />
                        <circle cx="220" cy="160" r="6" />
                    </svg>
                    <div className={`${styles.node} ${styles.ai}`}><BrainCircuit /></div>
                    <div className={`${styles.node} ${styles.apps}`}><Layers3 /></div>
                    <div className={`${styles.node} ${styles.data}`}><Database /></div>
                    <div className={`${styles.node} ${styles.integration}`}><Network /></div>
                    <div className={styles.platform} />
                </div>
            </div>
        </section>
    );
}
