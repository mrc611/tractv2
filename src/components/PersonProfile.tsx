"use client";

import { useRef, useState } from "react";
import { AsYouType } from "libphonenumber-js/min";
import {
  AtSign,
  ChevronLeft,
  ChevronRight,
  Info,
  LockKeyhole,
  MessageCircle,
  Phone,
  UserMinus,
  UserPlus,
  Video,
} from "lucide-react";
import type { Person, Snapshot } from "@/lib/types";
import { useScreenHistory } from "@/lib/nav";
import { Avatar } from "./ui";
import {
  TGExpandableProfileHeader,
  TGHeader,
  TGNavigationStack,
  TGPhotoViewer,
  TGSectionGroup,
} from "./tg-ios-kit";

function members(count: number) {
  const rest = count % 100;
  const last = count % 10;
  if (rest >= 11 && rest <= 14) return `${count} участников`;
  if (last === 1) return `${count} участник`;
  if (last >= 2 && last <= 4) return `${count} участника`;
  return `${count} участников`;
}

export function PersonProfile({
  person,
  data,
  onClose,
  onWrite,
  onSecret,
  onCall,
  onOpenChat,
  isContact,
  onToggleContact,
}: {
  person: Person;
  data: Snapshot;
  onClose: () => void;
  onWrite: () => void;
  onSecret: () => void;
  onCall: (video: boolean) => void;
  onOpenChat: (id: string) => void;
  isContact: boolean;
  onToggleContact: () => void;
}) {
  const surface = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [viewer, setViewer] = useState(false);
  const [expanded, setExpanded] = useState(false);
  useScreenHistory(true, onClose);
  // Telegram shows "Groups in common": the same room must contain both people.
  const shared = data.chats.filter(
    (chat) =>
      chat.kind === "group" &&
      chat.memberIds.includes(person.id) &&
      chat.memberIds.includes(data.me.id),
  );
  const phone = person.phone ? new AsYouType().input(person.phone) : "";
  return (
    <section className="tg-settings tg-profile-screen">
      <TGNavigationStack
        surfaceRef={surface}
        open
        mobile
        allowSwipe={!viewer}
        onClose={onClose}
      >
        <div
          ref={surface}
          className={`tg-settings-page${expanded ? " expanded" : ""}`}
        >
          <TGHeader className="tg-topbar">
            <button className="tg-circle" onClick={onClose} aria-label="Назад">
              <ChevronLeft size={22} />
            </button>
            <span className="tg-topbar-title">Профиль</span>
            <span className="tg-circle ghost" aria-hidden="true" />
          </TGHeader>
          <div className="tg-settings-scroll tg-profile-scroll" ref={scroll}>
            <TGExpandableProfileHeader
              name={person.name}
              subtitle={person.online ? "в сети" : "был(а) недавно"}
              avatar={
                <Avatar
                  src={person.avatar}
                  name={person.name}
                  size={104}
                  online={person.online}
                />
              }
              expanded={expanded}
              onExpand={() => setExpanded(true)}
              onPhoto={() => setViewer(true)}
              scrollRef={scroll}
              gestures={!viewer}
            />
            <div className="tg-profile-actions">
              <button type="button" onClick={onWrite}>
                <span>
                  <MessageCircle size={19} />
                </span>
                Написать
              </button>
              <button type="button" onClick={() => onCall(false)}>
                <span>
                  <Phone size={19} />
                </span>
                Звонок
              </button>
              <button type="button" onClick={() => onCall(true)}>
                <span>
                  <Video size={19} />
                </span>
                Видео
              </button>
              <button type="button" onClick={onSecret}>
                <span>
                  <LockKeyhole size={19} />
                </span>
                Секретно
              </button>
            </div>
            <TGSectionGroup>
              {phone && (
                <div className="tg-row static">
                  <span className="tg-icon green">
                    <Phone size={17} />
                  </span>
                  <span className="tg-row-copy">
                    мобильный
                    <small>{phone}</small>
                  </span>
                </div>
              )}
              {person.handle && (
                <div className="tg-row static">
                  <span className="tg-icon blue">
                    <AtSign size={17} />
                  </span>
                  <span className="tg-row-copy">
                    имя пользователя
                    <small>@{person.handle}</small>
                  </span>
                </div>
              )}
              <div className="tg-row static">
                <span className="tg-icon grey">
                  <Info size={17} />
                </span>
                <span className="tg-row-copy">
                  о себе
                  <small>{person.bio || "Пользователь Tract"}</small>
                </span>
              </div>
            </TGSectionGroup>
            <TGSectionGroup>
              <button
                type="button"
                className={`tg-row${isContact ? " danger" : ""}`}
                onClick={onToggleContact}
              >
                <span
                  className={`tg-icon ${isContact ? "red" : "green"}`}
                >
                  {isContact ? (
                    <UserMinus size={17} />
                  ) : (
                    <UserPlus size={17} />
                  )}
                </span>
                <span className="tg-row-copy" style={isContact ? { color: "#ff453a" } : undefined}>
                  {isContact ? "Удалить из контактов" : "Добавить в контакты"}
                </span>
              </button>
            </TGSectionGroup>
            {shared.length > 0 && (
              <>
                <div className="tg-section-label">
                  {"Общие чаты · " + shared.length}
                </div>
                <TGSectionGroup>
                  {shared.map((chat) => (
                    <button
                      type="button"
                      className="tg-row"
                      key={chat.id}
                      onClick={() => onOpenChat(chat.id)}
                    >
                      <Avatar name={chat.name} src={chat.avatar} size={30} />
                      <span className="tg-row-copy">
                        {chat.name}
                        <small>{members(chat.memberIds.length)}</small>
                      </span>
                      <ChevronRight size={17} className="tg-chevron" />
                    </button>
                  ))}
                </TGSectionGroup>
              </>
            )}
          </div>
        </div>
      </TGNavigationStack>
      <TGPhotoViewer
        open={viewer}
        src={person.avatar}
        name={person.name}
        onClose={() => setViewer(false)}
      />
    </section>
  );
}
