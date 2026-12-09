import {
  LayoutDashboard,
  ArrowLeftRight,
  Settings,
  Wallet,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router';
import { FolderStatus } from '@renderer/components/FolderStatus';
import { ThemeToggle } from '@renderer/components/ThemeToggle';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from '@renderer/components/ui/sidebar';

export function AppSidebar(): React.JSX.Element {
  const { t } = useTranslation();
  const items = [
    { to: '/', label: t('nav.overview'), icon: LayoutDashboard },
    { to: '/accounts', label: t('nav.accounts'), icon: Wallet },
    { to: '/transactions', label: t('nav.transactions'), icon: ArrowLeftRight },
    { to: '/settings', label: t('settings.title'), icon: Settings },
  ];
  return (
    <Sidebar>
      <SidebarHeader>
        <span className="px-2 py-1 text-lg font-semibold">MutumCash</span>
      </SidebarHeader>
      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupContent>
            <SidebarMenu>
              {items.map(({ to, label, icon: Icon }) => (
                <SidebarMenuItem key={to}>
                  <NavLink to={to} end={to === '/'}>
                    {({ isActive }) => (
                      <SidebarMenuButton asChild isActive={isActive}>
                        <span>
                          <Icon />
                          {label}
                        </span>
                      </SidebarMenuButton>
                    )}
                  </NavLink>
                </SidebarMenuItem>
              ))}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>
      <SidebarFooter className="flex-row items-center justify-between gap-2">
        <FolderStatus />
        <ThemeToggle />
      </SidebarFooter>
    </Sidebar>
  );
}
