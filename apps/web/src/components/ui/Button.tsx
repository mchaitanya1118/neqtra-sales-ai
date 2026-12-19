import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/cn';

interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'outline' | 'pill';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'primary', size = 'md', loading, disabled, children, ...props }, ref) => {
    const variants = {
      primary:
        'bg-[#111827] text-white hover:bg-[#1F2937] border border-transparent shadow-sm',
      secondary:
        'bg-white text-[#111827] hover:bg-[#F8F9FB] border border-[#E5E7EB] shadow-card',
      outline: 'bg-white text-[#111827] hover:bg-[#F8F9FB] border border-[#E5E7EB]',
      pill: 'bg-[#111827] text-white hover:bg-[#1F2937] border border-transparent rounded-full shadow-sm',
      ghost: 'bg-transparent text-[#4B5563] hover:bg-[#F1F3F6] hover:text-[#111827]',
      danger: 'bg-[#DC2626] text-white hover:bg-[#B91C1C] border border-transparent',
    };

    const sizes = {
      sm: 'h-8 px-3 text-xs font-medium rounded-md',
      md: 'h-9 px-4 text-sm font-medium rounded-lg',
      lg: 'h-11 px-5 text-sm font-semibold rounded-lg',
    };

    return (
      <button
        ref={ref}
        disabled={disabled || loading}
        className={cn(
          'inline-flex items-center justify-center gap-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-1 disabled:opacity-50 disabled:pointer-events-none',
          variants[variant],
          sizes[size],
          className
        )}
        {...props}
      >
        {loading && <Loader2 className="h-4 w-4 animate-spin" />}
        {children}
      </button>
    );
  }
);
Button.displayName = 'Button';
