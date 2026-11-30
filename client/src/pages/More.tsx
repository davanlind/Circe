import React from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { LogOut, MonitorPlay, Moon, Sun } from 'lucide-react';
import { Button } from '../components/ui';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { moreItems } from '../components/layout/navigation';
import { Emblem } from '../components/ui/Emblem';
import { SECTION_EMBLEMS } from '../design/sectionEmblems';

// Every section shares the Circe icon's look, like a set of matching app
// icons: a violet-tinted glass tile holding a mythic emblem in glowing hearth
// gold (`.section-tile`, design/sectionEmblems.ts). The emblem and the label
// tell the sections apart; a section without an emblem keeps its line icon.

/**
 * "More", the last tab of the phone's bottom bar: every section that has no
 * tab of its own, as a grid of icons, with the account, the theme and the way
 * out. It replaces the side menu on a phone, so nothing is listed twice.
 */
const More: React.FC = () => {
    const { t } = useTranslation(['nav', 'kiosk']);
    const { user, logout, isModuleEnabled } = useAuth();
    const { setTheme, actualTheme } = useTheme();

    const tiles = [
        ...moreItems()
            .filter((item) => !item.module || isModuleEnabled(item.module))
            .map((item) => ({ href: item.href, icon: item.icon, label: t(item.labelKey) })),
        // The wall display leaves the app's frame: it is a section all the same.
        ...(isModuleEnabled('kiosk') ? [{ href: '/kiosk', icon: MonitorPlay, label: t('kiosk:settings.title') }] : []),
    ];

    return (
        <div className="mx-auto max-w-3xl space-y-6">
            <div className="flex items-center gap-3 rounded-card border border-border bg-card p-4">
                {user?.avatar_url ? (
                    <img src={user.avatar_url} alt="" className="h-12 w-12 shrink-0 rounded-full object-cover" />
                ) : (
                    <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-primary-soft text-body font-semibold text-primary">
                        {user?.name?.charAt(0) || 'U'}
                    </div>
                )}
                <div className="min-w-0 flex-1">
                    <p className="truncate text-body font-semibold text-foreground">{user?.name}</p>
                    <p className="truncate text-micro text-muted-foreground">{user?.email}</p>
                </div>
            </div>

            <nav aria-label={t('more.title')}>
                <ul className="grid grid-cols-3 gap-x-2 gap-y-5 sm:grid-cols-4 lg:grid-cols-6">
                    {tiles.map((tile) => {
                        const Icon = tile.icon;
                        const emblem = SECTION_EMBLEMS[tile.href];
                        return (
                            <li key={tile.href}>
                                <Link
                                    to={tile.href}
                                    className="group flex flex-col items-center gap-2 rounded-card px-1 py-1 text-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                >
                                    <span className="section-tile flex h-16 w-16 items-center justify-center rounded-[1.25rem] transition-transform duration-fast ease-soft group-hover:scale-105 group-active:scale-95">
                                        {emblem ? (
                                            <Emblem name={emblem} className="icon-glow h-9 w-9" />
                                        ) : (
                                            <Icon className="icon-glow h-7 w-7" />
                                        )}
                                    </span>
                                    <span className="line-clamp-2 text-micro font-medium leading-tight text-foreground">{tile.label}</span>
                                </Link>
                            </li>
                        );
                    })}
                </ul>
            </nav>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Button variant="secondary" onClick={() => setTheme(actualTheme === 'dark' ? 'light' : 'dark')}>
                    {actualTheme === 'dark' ? <Sun className="mr-2 h-4 w-4" /> : <Moon className="mr-2 h-4 w-4" />}
                    {actualTheme === 'dark' ? t('more.lightTheme') : t('more.darkTheme')}
                </Button>
                <Button variant="ghost" onClick={logout} className="text-destructive hover:bg-destructive/10 hover:text-destructive">
                    <LogOut className="mr-2 h-4 w-4" />
                    {t('user.logout')}
                </Button>
            </div>
        </div>
    );
};

export default More;
