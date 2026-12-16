/// <reference types="@testing-library/jest-dom" />
import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ArticleFormDialog from '..';

jest.mock('@site/src/context/AuthContext', () => ({
    useAuth: () => ({ user: null, token: null }),
}));

// Keep the actual upload trigger and hidden file input while replacing the
// UI5 layout components that depend on a browser custom-element runtime.
jest.mock('@ui5/webcomponents-react', () => {
    type ContainerProps = {
        children?: React.ReactNode;
        labelContent?: React.ReactNode;
        endContent?: React.ReactNode;
        header?: React.ReactNode;
        footer?: React.ReactNode;
        open?: boolean;
    };
    const Container = ({ children }: ContainerProps) => <div>{children}</div>;
    return {
        Bar: ({ children, endContent }: ContainerProps) => <div>{children}{endContent}</div>,
        Button: ({ children, onClick, disabled }: React.ButtonHTMLAttributes<HTMLButtonElement>) => (
            <button type="button" onClick={onClick} disabled={disabled}>{children}</button>
        ),
        Dialog: ({ open, children, header, footer }: ContainerProps) => (
            open ? <div role="dialog">{header}{children}{footer}</div> : null
        ),
        Form: Container,
        FormItem: ({ children, labelContent }: ContainerProps) => <div>{labelContent}{children}</div>,
        Icon: () => <span aria-hidden="true" />,
        Input: (props: React.InputHTMLAttributes<HTMLInputElement>) => <input {...props} />,
        Label: Container,
        TextArea: ({ maxlength, ...props }: React.TextareaHTMLAttributes<HTMLTextAreaElement> & { maxlength?: number }) => (
            <textarea {...props} maxLength={maxlength} />
        ),
        Title: Container,
        FlexBox: Container,
        Text: Container,
    };
});

function renderDialog() {
    const view = render(
        <ArticleFormDialog
            open
            initialData={{ title: 'An article', description: '', tags: [], authors: [] }}
            onDataChange={jest.fn()}
            onSave={jest.fn()}
            onCancel={jest.fn()}
        />
    );
    const input = view.container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const openPicker = jest.spyOn(input, 'click').mockImplementation(() => {});
    const trigger = screen.getByRole('button', { name: 'Upload a spotlight image' });
    return { trigger, openPicker };
}

afterEach(() => {
    jest.restoreAllMocks();
});

describe('ArticleFormDialog keyboard upload', () => {
    it.each(['Enter', ' '])('opens the file picker synchronously on %s without its default action', (key) => {
        const { trigger, openPicker } = renderDialog();
        trigger.focus();

        expect(fireEvent.keyDown(trigger, { key })).toBe(false);
        expect(openPicker).toHaveBeenCalledTimes(1);
    });

    it('lets a keyboard user reach the upload trigger and activate it with Enter', async () => {
        const user = userEvent.setup();
        const { trigger, openPicker } = renderDialog();

        for (let index = 0; index < 10 && document.activeElement !== trigger; index++) {
            await user.tab();
        }
        expect(trigger).toHaveFocus();
        await user.keyboard('{Enter}');

        expect(openPicker).toHaveBeenCalledTimes(1);
    });
});
