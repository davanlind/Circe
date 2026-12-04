import React from 'react';
import { badgeInk, initialOf } from '../../lib/sharedNotes';
import { cn } from '../../lib/utils';

// Who wrote a Shared Note, the household's way: the D / M initial on a round
// badge in the member's own colour (Family page), glowing faintly like a wax
// seal by the hearth. Without a member colour, a hearth-gold ring. With a
// photo, the photo, sealed with the initial at its corner. Decorative: the
// author's name is always written beside it.

const SIZES = {
    sm: 'h-8 w-8 text-[0.8rem]',
    md: 'h-10 w-10 text-[0.95rem]',
    lg: 'h-12 w-12 text-[1.15rem]',
} as const;

const SEAL_SIZES = {
    sm: 'h-4 w-4 text-[0.55rem]',
    md: 'h-5 w-5 text-[0.65rem]',
    lg: 'h-6 w-6 text-[0.75rem]',
} as const;

export interface MemberBadgeProps {
    name: string;
    initial?: string | null;
    color?: string | null;
    avatar?: string | null;
    size?: keyof typeof SIZES;
    className?: string;
}

const Seal: React.FC<{ initial: string; color: string | null; className: string }> = ({ initial, color, className }) => (
    <span
        className={cn('member-badge', className)}
        data-tone={color ? 'member' : 'hearth'}
        data-ink={color ? badgeInk(color) : undefined}
        style={color ? ({ '--member': color } as React.CSSProperties) : undefined}
    >
        {initial}
    </span>
);

export const MemberBadge: React.FC<MemberBadgeProps> = ({ name, initial, color = null, avatar = null, size = 'md', className }) => {
    const letter = initial || initialOf(name);
    if (!avatar) {
        return (
            <span aria-hidden="true" title={name} className={cn('inline-flex shrink-0', className)}>
                <Seal initial={letter} color={color} className={SIZES[size]} />
            </span>
        );
    }
    return (
        <span aria-hidden="true" title={name} className={cn('relative inline-flex shrink-0', className)}>
            <img src={avatar} alt="" className={cn('rounded-full object-cover', SIZES[size])} />
            <Seal initial={letter} color={color} className={cn('absolute -bottom-1 -right-1', SEAL_SIZES[size])} />
        </span>
    );
};

export default MemberBadge;
