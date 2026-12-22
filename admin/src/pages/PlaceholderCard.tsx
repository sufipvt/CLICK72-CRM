import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useDocumentTitle } from "@/lib/use-document-title";

export interface PlaceholderCardProps {
  title: string;
  description: string;
  section?: string;
  children?: ReactNode;
}

export function PlaceholderCard({ title, description, section = "Placeholder", children }: PlaceholderCardProps) {
  useDocumentTitle(title);

  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="text-xl">{title}</CardTitle>
            <Badge variant="secondary">{section}</Badge>
          </div>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
        {children ? <CardContent>{children}</CardContent> : null}
      </Card>
    </div>
  );
}
