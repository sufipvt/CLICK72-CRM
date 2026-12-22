import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useDocumentTitle } from "@/lib/use-document-title";

export interface StatusPageProps {
  title: string;
  code: string;
  description: string;
}

export function StatusPage({ title, code, description }: StatusPageProps) {
  useDocumentTitle(title);

  return (
    <main className="min-h-screen bg-surface-muted text-ink flex items-center justify-center p-4">
      <Card className="w-full max-w-md text-center">
        <CardHeader>
          <p className="text-sm font-semibold text-brand-600">{code}</p>
          <CardTitle className="text-xl">{title}</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        <CardContent className="flex justify-center gap-3">
          <Button asChild className="min-h-11">
            <Link to="/login">Go to login</Link>
          </Button>
          <Button variant="outline" asChild className="min-h-11">
            <Link to="/t/demo/dashboard">Workspace</Link>
          </Button>
        </CardContent>
      </Card>
    </main>
  );
}
