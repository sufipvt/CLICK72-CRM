import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function CannotAddLeadsCard({ tenantId }: { tenantId: string }) {
  return (
    <Card className="mx-auto w-full max-w-md text-center">
      <CardHeader>
        <p className="text-sm font-semibold text-brand-600">403</p>
        <CardTitle className="text-xl">Cannot add leads</CardTitle>
        <CardDescription>You don&apos;t have permission to add leads.</CardDescription>
      </CardHeader>
      <CardContent className="flex justify-center">
        <Button variant="outline" asChild className="min-h-11">
          <Link to={`/t/${tenantId}/leads`}>Back to leads</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
