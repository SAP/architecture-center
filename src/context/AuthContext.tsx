import React, { createContext, useState, useEffect, useContext, ReactNode, useRef } from 'react';
import { jwtDecode } from 'jwt-decode';
import { authStorage } from '../utils/authStorage';
import { useLocation, useHistory } from '@docusaurus/router';
import siteConfig from '@generated/docusaurus.config';
import { logger } from '../utils/logger';

const GITHUB_SESSION_DURATION_HOURS = 2;

interface GithubJwtPayload {
    username: string;
    email?: string;
    avatar?: string;
    githubAccessToken?: string;
    isSapEmployee?: boolean;
}

interface AuthUser {
    username: string;
    email?: string;
    avatar?: string;
    provider: 'github' | 'sap';
    githubAccessToken?: string;
    expiresAt?: number;
    isSapEmployee?: boolean;
    token?: string;
}
interface DualAuthUsers {
    github: AuthUser | null;
    sap: AuthUser | null;
}
interface AuthContextType {
    user: AuthUser | null;
    users: DualAuthUsers;
    loading: boolean;
    logout: (provider?: 'github' | 'sap' | 'all') => void;
    hasDualLogin: boolean;
    token: string | null;
    sapAuthToken: string | null;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider = ({ children }: { children: ReactNode }) => {
    const [isClient, setIsClient] = useState(false);

    useEffect(() => {
        setIsClient(true);
    }, []);

    // During SSR or initial render, provide default values and render children
    if (!isClient) {
        return (
            <AuthContext.Provider
                value={{
                    user: null,
                    users: { github: null, sap: null },
                    loading: true,
                    logout: () => {},
                    hasDualLogin: false,
                    token: null,
                    sapAuthToken: null,
                }}
            >
                {children}
            </AuthContext.Provider>
        );
    }

    // On client, use the full auth logic
    return <AuthLogicProvider>{children}</AuthLogicProvider>;
};

const AuthLogicProvider = ({ children }: { children: ReactNode }) => {
    const [user, setUser] = useState<AuthUser | null>(null);
    const [users, setUsers] = useState<DualAuthUsers>({ github: null, sap: null });
    const [loading, setLoading] = useState(true);
    const [token, setToken] = useState<string | null>(null); // This token is specifically for GitHub
    const location = useLocation();
    const history = useHistory();
    const sapLogoutTimerRef = useRef<NodeJS.Timeout | null>(null); // Ref to store the timer ID for SAP
    const githubLogoutTimerRef = useRef<NodeJS.Timeout | null>(null); // Ref to store the timer ID for GitHub

    const clearAllLogoutTimers = () => {
        if (sapLogoutTimerRef.current) {
            clearTimeout(sapLogoutTimerRef.current);
            sapLogoutTimerRef.current = null;
        }
        if (githubLogoutTimerRef.current) {
            clearTimeout(githubLogoutTimerRef.current);
            githubLogoutTimerRef.current = null;
        }
    };

    const scheduleSapTokenExpiryCheck = (expiresAt: number) => {
        if (sapLogoutTimerRef.current) clearTimeout(sapLogoutTimerRef.current); // Clear any existing SAP timer

        const currentTime = Math.floor(Date.now() / 1000); // Current time in seconds
        const timeLeft = expiresAt - currentTime; // Time left in seconds

        if (timeLeft <= 0) {
            logger.info('SAP token already expired. Logging out SAP user.');
            logout('sap');
            return;
        }

        // Schedule logout slightly before actual expiry (e.g., 5 seconds before)
        // Or directly at expiry if that's preferred
        const delay = (timeLeft - 5) * 1000; // Convert to milliseconds, logout 5 seconds early
        // Ensure delay is not negative or too small
        const effectiveDelay = Math.max(1000, delay); // Minimum 1 second delay

        sapLogoutTimerRef.current = setTimeout(() => {
            logger.info('SAP token expired or nearing expiry. Initiating SAP logout.');
            logout('sap');
        }, effectiveDelay);
    };

    const scheduleGithubTokenExpiryCheck = (expiresAt: number) => {
        if (githubLogoutTimerRef.current) clearTimeout(githubLogoutTimerRef.current);
        const timeLeft = expiresAt - Date.now();
        if (timeLeft <= 0) {
            logout('github');
            return;
        }
        githubLogoutTimerRef.current = setTimeout(() => logout('github'), timeLeft);
    };

    const checkAuthTokens = () => {
        const newUsers: DualAuthUsers = { github: null, sap: null };
        clearAllLogoutTimers(); // Clear timers whenever re-checking tokens

        try {
            const githubAuthDataString = localStorage.getItem('jwt_token');
            if (githubAuthDataString) {
                try {
                    const githubAuthData = JSON.parse(githubAuthDataString);
                    // Check if the token wrapper has an expiry and it's in the future
                    if (githubAuthData.expiresAt && Date.now() < githubAuthData.expiresAt) {
                        const decodedPayload = jwtDecode<GithubJwtPayload>(githubAuthData.token);
                        newUsers.github = {
                            username: decodedPayload.username,
                            email: decodedPayload.email,
                            avatar: decodedPayload.avatar,
                            provider: 'github',
                            githubAccessToken: decodedPayload.githubAccessToken,
                            expiresAt: githubAuthData.expiresAt,
                            isSapEmployee: decodedPayload.isSapEmployee === true,
                        };
                        setToken(githubAuthData.token);
                        scheduleGithubTokenExpiryCheck(githubAuthData.expiresAt);
                    } else {
                        // If expired, remove it
                        logger.info('GitHub session expired, removing token.');
                        localStorage.removeItem('jwt_token');
                        setToken(null);
                    }
                } catch {
                    logger.error('Invalid GitHub JWT data found, removing it.');
                    localStorage.removeItem('jwt_token');
                    setToken(null);
                }
            } else {
                setToken(null);
            }

            const authData = authStorage.load();
            if (authData && authData.token) {
                // Only check if token exists
                try {
                    const decodedSapToken = jwtDecode<{ exp?: number; email?: string }>(authData.token);
                    if (decodedSapToken.exp) {
                        const currentTime = Math.floor(Date.now() / 1000);
                        if (decodedSapToken.exp > currentTime) {
                            // Token is still valid
                            newUsers.sap = {
                                username: (authData.email || decodedSapToken.email || '').split('@')[0],
                                email: authData.email || decodedSapToken.email,
                                provider: 'sap',
                                expiresAt: decodedSapToken.exp, // Store expiry for SAP user
                                token: authData.token,
                            };
                            scheduleSapTokenExpiryCheck(decodedSapToken.exp); // Schedule check
                        } else {
                            logger.info('SAP token found but is expired. Clearing SAP auth data.');
                            authStorage.clear();
                        }
                    } else {
                        // No expiry in token, treat as valid for now but might be a legacy token
                        // Still create the user, but no auto-logout scheduling
                        newUsers.sap = {
                            username: authData.email.split('@')[0],
                            email: authData.email,
                            provider: 'sap',
                            token: authData.token,
                        };
                    }
                } catch {
                    logger.error('Invalid SAP token found in authStorage, removing it.');
                    authStorage.clear();
                }
            }

            setUsers(newUsers);
            if (newUsers.github && newUsers.sap) {
                setUser(newUsers.github);
            } else if (newUsers.github) {
                setUser(newUsers.github);
            } else if (newUsers.sap) {
                setUser(newUsers.sap);
            } else {
                setUser(null);
            }
        } catch {
            logger.error('Error processing authentication tokens');
            localStorage.removeItem('jwt_token');
            authStorage.clear();
            setUser(null);
            setUsers({ github: null, sap: null });
            setToken(null);
            clearAllLogoutTimers();
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        const initializeAuth = async () => {
            const params = new URLSearchParams(location.search);
            const githubTokenFromUrl = params.get('token');
            const sapAuthToken = params.get('t');
            const logoutSuccess = params.get('logout');
            const logoutProvider = params.get('provider');

            if (githubTokenFromUrl) {
                // SECURITY: Immediately clear token from URL to prevent exposure in:
                // - Browser history
                // - Server logs
                // - Referer headers
                history.replace(window.location.pathname);

                // Create a session expiry for the GitHub token
                const expiresAt = Date.now() + GITHUB_SESSION_DURATION_HOURS * 60 * 60 * 1000;
                const githubAuthData = { token: githubTokenFromUrl, expiresAt };
                localStorage.setItem('jwt_token', JSON.stringify(githubAuthData));

                // We will re-check tokens which will also schedule the expiry timer
                checkAuthTokens();
                // No immediate return or redirect, let the component re-render
            } else if (sapAuthToken) {
                // SECURITY: Immediately clear token from URL to prevent exposure
                history.replace({ ...location, search: '' });

                // When SAP token is received, save it with expiry
                authStorage.save({ token: sapAuthToken });
                try {
                    const SAP_API = siteConfig.customFields.backendUrl as string;
                    const userInfoUrl = new URL(`${SAP_API}/user/getUserInfo`);
                    userInfoUrl.searchParams.append('isNewLogin', 'true');
                    const responseUser = await fetch(userInfoUrl.toString(), {
                        headers: { Authorization: `Bearer ${sapAuthToken}` },
                        mode: 'cors',
                    });
                    if (responseUser.ok) {
                        const dataUser = await responseUser.json();
                        // Update authStorage with email, which will also update/ensure expiry is set
                        authStorage.update({ email: dataUser.email });

                        // Rebuild auth state immediately so users.sap (with its token) is
                        // populated right away, instead of waiting for the storage event below.
                        // Mirrors the GitHub branch above and avoids a transient window where the
                        // SAP token is missing on the first request after SAP login.
                        checkAuthTokens();
                    } else {
                        logger.error('Failed to fetch SAP user info');
                        authStorage.clear();
                    }
                } catch {
                    logger.error('Error fetching SAP user info');
                    authStorage.clear();
                }
                window.dispatchEvent(new Event('storage'));
            } else if (logoutSuccess === 'success' && logoutProvider) {
                history.replace({ ...location, search: '' });
                checkAuthTokens();
            } else {
                checkAuthTokens();
            }
            setLoading(false);
        };
        initializeAuth();
        const handleStorageChange = () => {
            checkAuthTokens();
        };
        window.addEventListener('storage', handleStorageChange);
        return () => {
            window.removeEventListener('storage', handleStorageChange);
            clearAllLogoutTimers(); // Clear timers on unmount
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [location, history]);

    // Get baseUrl from site config
    const baseUrl = siteConfig.baseUrl || '/';

    const logout = (provider?: 'github' | 'sap' | 'all') => {
        const SAP_API = siteConfig.customFields.backendUrl as string;
        clearAllLogoutTimers();

        if (!provider || provider === 'all') {
            // Clear both storage systems locally first
            localStorage.removeItem('jwt_token');
            authStorage.clear();
            setUser(null);
            setUsers({ github: null, sap: null });

            // Always redirect to base URL regardless of authentication type
            const baseRedirectUrl = window.location.origin + baseUrl;
            if (users.sap) {
                const logoutUrl = new URL(`${SAP_API}/user/logout`);
                logoutUrl.searchParams.append('provider', 'sap');
                logoutUrl.searchParams.append('origin_uri', baseRedirectUrl);
                window.location.href = logoutUrl.toString();
            } else {
                window.location.href = baseRedirectUrl;
            }
        } else if (provider === 'github') {
            // Clear only GitHub authentication locally
            localStorage.removeItem('jwt_token');
            setToken(null);
            const newUsers = { ...users, github: null };
            setUsers(newUsers);
            const baseRedirectUrl = window.location.origin + baseUrl;
            if (newUsers.sap) {
                setUser(newUsers.sap);
                // Re-schedule SAP timer if SAP user is still logged in
                if (newUsers.sap.expiresAt) {
                    scheduleSapTokenExpiryCheck(newUsers.sap.expiresAt);
                }
            } else {
                setUser(null);
            }
            // Trigger storage event to sync other tabs without a full page reload
            window.location.href = baseRedirectUrl;
            window.dispatchEvent(new Event('storage'));
        } else if (provider === 'sap') {
            const authData = authStorage.load();
            const sapAuthToken = authData?.token;
            authStorage.clear();
            const newUsers = { ...users, sap: null };
            setUsers(newUsers);

            // Always redirect to base URL for consistency
            const baseRedirectUrl = window.location.origin + baseUrl;

            if (sapAuthToken) {
                // NOTE: We don't pass the token in URL to avoid exposure in browser history/logs
                // The backend should use session cookies for logout verification
                const logoutUrl = new URL(`${SAP_API}/user/logout`);
                logoutUrl.searchParams.append('origin_uri', baseRedirectUrl);

                if (newUsers.github) {
                    setUser(newUsers.github);
                } else {
                    setUser(null);
                }
                window.location.href = logoutUrl.toString();
            } else {
                logger.info('No SAP token found during SAP logout, clearing locally and redirecting to base URL.');
                if (newUsers.github) {
                    setUser(newUsers.github);
                    // No need to schedule github timer, it's already running if valid
                } else {
                    setUser(null);
                }
                window.location.href = baseRedirectUrl;
            }
        }
    };

    const hasDualLogin = !!(users.github && users.sap);

    return (
        <AuthContext.Provider value={{ user, users, loading, logout, hasDualLogin, token, sapAuthToken: users.sap?.token ?? null }}>
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (context === undefined) {
        throw new Error('useAuth must be used within an AuthProvider');
    }
    return context;
};
