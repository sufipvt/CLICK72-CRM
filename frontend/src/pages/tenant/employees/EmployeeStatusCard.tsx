import { Link } from "react-router";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface EmployeeStatusCardProps {
  code: string;
  title: string;
  description: string;
  actionLabel: string;
  actionTo: string;
}

export function EmployeeStatusCard({ code, title, description, actionLabel, actionTo }: EmployeeStatusCardProps) {
  return (
    <Card className="mx-auto w-full max-w-md text-center">
      <CardHeader>
        <p className="text-sm font-semibold text-brand-600">{code}</p>
        <CardTitle className="text-xl">{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex justify-center">
        <Button asChild className="min-h-11">
          <Link to={actionTo}>{actionLabel}</Link>
        </Button>
      </CardContent>
    </Card>
  );
}
