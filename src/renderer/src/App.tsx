import {
  QueryCache,
  QueryClient,
  QueryClientProvider,
} from '@tanstack/react-query';
import { useState } from 'react';
import { toast } from 'sonner';
import { HashRouter, Route, Routes } from 'react-router';
import { AppSidebar } from '@renderer/components/AppSidebar';
import { MonthPicker } from '@renderer/components/MonthPicker';
import { SidebarInset, SidebarProvider } from '@renderer/components/ui/sidebar';
import { Toaster } from '@renderer/components/ui/sonner';
import { TooltipProvider } from '@renderer/components/ui/tooltip';
import { useDataChangedInvalidation } from '@renderer/lib/api';
import { useTheme } from '@renderer/hooks/useTheme';
import { AccountsRoute } from '@renderer/routes/accounts';
import { OverviewRoute } from '@renderer/routes/overview';
import { TransactionsRoute } from '@renderer/routes/transactions';

function Shell(): React.JSX.Element {
  useTheme();
  useDataChangedInvalidation();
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
            <Route path="/contas" element={<AccountsRoute />} />
            <Route path="/lancamentos" element={<TransactionsRoute />} />
          </Routes>
        </main>
      </SidebarInset>
      <Toaster />
    </SidebarProvider>
  );
}

function App(): React.JSX.Element {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({
          onError: (e) => void toast.error(e.message),
        }),
        defaultOptions: { queries: { staleTime: 30_000, retry: false } },
      }),
  );
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <HashRouter>
          <Shell />
        </HashRouter>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

export default App;
