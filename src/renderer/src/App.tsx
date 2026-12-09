import {
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { HashRouter, Navigate, Route, Routes } from 'react-router';
import { AppSidebar } from '@renderer/components/AppSidebar';
import { BackupNotices } from '@renderer/components/BackupNotices';
import { FolderGate } from '@renderer/components/FolderGate';
import { MonthPicker } from '@renderer/components/MonthPicker';
import { StartupGate } from '@renderer/components/StartupGate';
import { SidebarInset, SidebarProvider } from '@renderer/components/ui/sidebar';
import { Toaster } from '@renderer/components/ui/sonner';
import { TooltipProvider } from '@renderer/components/ui/tooltip';
import { useDataChangedInvalidation } from '@renderer/lib/api';
import { useTheme } from '@renderer/hooks/useTheme';
import { AccountsRoute } from '@renderer/routes/accounts';
import { OverviewRoute } from '@renderer/routes/overview';
import { SettingsRoute } from '@renderer/routes/settings';
import { TransactionsRoute } from '@renderer/routes/transactions';

function Shell(): React.JSX.Element {
  return (
    <SidebarProvider>
      <AppSidebar />
      <SidebarInset>
        <header className="flex items-center border-b px-6 py-3">
          <MonthPicker />
        </header>
        <main className="flex-1 p-6">
          <Routes>
            <Route path="/" element={<OverviewRoute />} />
            <Route path="/accounts" element={<AccountsRoute />} />
            <Route path="/transactions" element={<TransactionsRoute />} />
            <Route path="/settings" element={<SettingsRoute />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </SidebarInset>
    </SidebarProvider>
  );
}

/** Mounted once, above the startup gate, so Welcome also reacts to DB changes. */
function DataChangedListener(): null {
  useDataChangedInvalidation();
  return null;
}

function App(): React.JSX.Element {
  useTheme();
  const [queryClient] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({
          onError: (e, query) => {
            if (query.meta?.silentError) return;
            void toast.error(e.message);
          },
        }),
        defaultOptions: { queries: { staleTime: 30_000, retry: false } },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <DataChangedListener />
      <TooltipProvider>
        <HashRouter>
          <FolderGate>
            <StartupGate>
              <Shell />
            </StartupGate>
          </FolderGate>
        </HashRouter>
        <BackupNotices />
        <Toaster />
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
