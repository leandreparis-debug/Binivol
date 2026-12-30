"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { cn } from "@/lib/cn";
import { Input, type InputProps } from "./Field";
import { IconButton } from "./IconButton";

/**
 * Password field with « Afficher » and « Masquer ». Hidden again when its form
 * is sent, so that password managers recognise it.
 */
export function PasswordInput({
  className,
  ref,
  ...props
}: Omit<InputProps, "type"> & {
  ref?: React.Ref<HTMLInputElement>;
}) {
  const [shown, setShown] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const form = box.current?.closest("form");
    const hide = () => {
      setShown(false);
    };
    form?.addEventListener("submit", hide);
    return () => form?.removeEventListener("submit", hide);
  }, []);
  const Icon = shown ? EyeOff : Eye;
  return (
    <span ref={box} className="relative block">
      <Input
        ref={ref}
        {...props}
        type={shown ? "text" : "password"}
        autoCapitalize="none"
        spellCheck={false}
        className={cn("pr-14", className)}
      />
      <IconButton
        variant="surface"
        aria-label={shown ? "Masquer le mot de passe" : "Afficher le mot de passe"}
        className="absolute inset-y-0.5 right-1"
        onClick={() => {
          setShown(!shown);
        }}
      >
        <Icon aria-hidden="true" className="size-5" />
      </IconButton>
    </span>
  );
}
